#include "exit_mode_manager.hpp"

#include "process_supervisor.hpp"

#include <llarp/constants/files.hpp>

#include <algorithm>
#include <array>
#include <cctype>
#include <chrono>
#include <cstdint>
#include <cstdlib>
#include <fstream>
#include <optional>
#include <sstream>
#include <string>
#include <vector>

#ifdef __linux__
#  include <arpa/inet.h>
#  include <unistd.h>
#endif

namespace lokinet::webserver
{
  namespace
  {
    constexpr std::string_view kDefaultExitIfaddr = "10.0.0.1/16";
    constexpr std::string_view kDefaultExitKeyfile = "exit.private";
    constexpr std::chrono::milliseconds kCommandTimeout{5000};

    struct IniLine
    {
      std::string key;
      std::string value;
    };

    struct CommandResult
    {
      bool launched = false;
      int exit_code = -1;
      std::string output;
      std::string error;
    };

    std::string
    trim_copy(std::string in)
    {
      while (not in.empty() and std::isspace(static_cast<unsigned char>(in.front())))
        in.erase(in.begin());
      while (not in.empty() and std::isspace(static_cast<unsigned char>(in.back())))
        in.pop_back();
      return in;
    }

    std::string
    lower_copy(std::string value)
    {
      std::transform(
          value.begin(),
          value.end(),
          value.begin(),
          [](unsigned char c) { return static_cast<char>(std::tolower(c)); });
      return value;
    }

    bool
    is_truthy_value(std::string_view value)
    {
      const auto lower = lower_copy(trim_copy(std::string{value}));
      return lower == "1" || lower == "true" || lower == "yes" || lower == "on";
    }

    std::optional<IniLine>
    parse_ini_line(std::string_view raw)
    {
      auto trimmed = trim_copy(std::string{raw});
      if (trimmed.empty() || trimmed.starts_with('#') || trimmed.starts_with(';'))
        return std::nullopt;

      const auto eq = trimmed.find('=');
      if (eq == std::string::npos || eq == 0)
        return std::nullopt;

      return IniLine{
          trim_copy(trimmed.substr(0, eq)),
          trim_copy(trimmed.substr(eq + 1)),
      };
    }

    bool
    has_ini_key(std::string_view content, std::string_view section, std::string_view key)
    {
      std::string current_section;
      std::stringstream in{std::string{content}};
      std::string raw;
      while (std::getline(in, raw))
      {
        auto line = trim_copy(raw);
        if (line.starts_with('[') && line.ends_with(']'))
        {
          current_section = trim_copy(line.substr(1, line.size() - 2));
          continue;
        }
        if (current_section != section)
          continue;
        if (auto parsed = parse_ini_line(raw); parsed && parsed->key == key)
          return true;
      }
      return false;
    }

    std::string
    read_ini_value(std::string_view content, std::string_view section, std::string_view key)
    {
      std::string current_section;
      std::stringstream in{std::string{content}};
      std::string raw;
      while (std::getline(in, raw))
      {
        auto line = trim_copy(raw);
        if (line.starts_with('[') && line.ends_with(']'))
        {
          current_section = trim_copy(line.substr(1, line.size() - 2));
          continue;
        }
        if (current_section != section)
          continue;
        if (auto parsed = parse_ini_line(raw); parsed && parsed->key == key)
          return parsed->value;
      }
      return {};
    }

    bool
    upsert_ini_value(
        std::string& content, std::string_view section, std::string_view key, std::string_view value)
    {
      std::vector<std::string> lines;
      std::stringstream in{content};
      std::string raw;
      while (std::getline(in, raw))
        lines.push_back(raw);

      std::string current_section;
      int section_start = -1;
      int key_line = -1;
      size_t insert_at = lines.size();

      for (size_t i = 0; i < lines.size(); ++i)
      {
        auto line = trim_copy(lines[i]);
        if (line.starts_with('[') && line.ends_with(']'))
        {
          if (section_start >= 0 && current_section == section && key_line < 0)
          {
            insert_at = i;
            break;
          }
          current_section = trim_copy(line.substr(1, line.size() - 2));
          if (current_section == section)
            section_start = static_cast<int>(i);
          continue;
        }

        if (current_section != section)
          continue;

        if (auto parsed = parse_ini_line(lines[i]); parsed && parsed->key == key)
        {
          key_line = static_cast<int>(i);
          break;
        }
      }

      const std::string rendered = std::string{key} + "=" + std::string{value};
      if (key_line >= 0)
      {
        if (lines[static_cast<size_t>(key_line)] == rendered)
          return false;

        lines[static_cast<size_t>(key_line)] = rendered;
      }
      else if (section_start >= 0)
      {
        lines.insert(lines.begin() + static_cast<long>(insert_at), rendered);
      }
      else
      {
        if (!lines.empty() && !trim_copy(lines.back()).empty())
          lines.emplace_back();
        lines.push_back("[" + std::string{section} + "]");
        lines.push_back(rendered);
      }

      std::ostringstream out;
      for (size_t i = 0; i < lines.size(); ++i)
      {
        if (i)
          out << '\n';
        out << lines[i];
      }
      content = out.str();
      return true;
    }

    std::string
    resolve_data_dir(std::string_view content)
    {
      auto configured = trim_copy(read_ini_value(content, "router", "data-dir"));
      if (not configured.empty())
        return configured;
      return llarp::GetDefaultDataDir().string();
    }

    std::string
    default_exit_keyfile(std::string_view content)
    {
      return (fs::path{resolve_data_dir(content)} / std::string{kDefaultExitKeyfile}).string();
    }

    std::optional<std::string>
    ipv4_source_cidr_for_ifaddr(std::string_view ifaddr)
    {
#ifdef __linux__
      auto value = trim_copy(std::string{ifaddr});
      if (value.empty())
        return std::nullopt;

      const auto slash = value.find('/');
      if (slash == std::string::npos)
        return std::nullopt;

      const auto addr_str = value.substr(0, slash);
      const auto prefix_str = value.substr(slash + 1);
      int prefix = 0;
      try
      {
        prefix = std::stoi(prefix_str);
      }
      catch (...)
      {
        return std::nullopt;
      }
      if (prefix < 0 || prefix > 32)
        return std::nullopt;

      in_addr addr{};
      if (::inet_pton(AF_INET, addr_str.c_str(), &addr) != 1)
        return std::nullopt;

      const uint32_t host = ntohl(addr.s_addr);
      const uint32_t mask =
          prefix == 0 ? 0 : (0xffffffffu << static_cast<unsigned>(32 - prefix));
      const uint32_t network = host & mask;

      in_addr rendered{};
      rendered.s_addr = htonl(network);
      std::array<char, INET_ADDRSTRLEN> buf{};
      if (::inet_ntop(AF_INET, &rendered, buf.data(), buf.size()) == nullptr)
        return std::nullopt;

      return std::string{buf.data()} + "/" + std::to_string(prefix);
#else
      (void)ifaddr;
      return std::nullopt;
#endif
    }

    std::optional<std::string>
    detect_default_outbound_interface()
    {
#ifdef __linux__
      std::ifstream in{"/proc/net/route"};
      if (not in.is_open())
        return std::nullopt;

      std::string line;
      std::getline(in, line);  // header
      while (std::getline(in, line))
      {
        std::istringstream row{line};
        std::string iface;
        std::string destination;
        std::string gateway;
        std::string flags_hex;
        if (!(row >> iface >> destination >> gateway >> flags_hex))
          continue;

        unsigned long flags = 0;
        try
        {
          flags = std::stoul(flags_hex, nullptr, 16);
        }
        catch (...)
        {
          continue;
        }

        if (destination == "00000000" && iface != "lo" && (flags & 0x1u))
          return iface;
      }
#endif
      return std::nullopt;
    }

    std::optional<fs::path>
    find_program(std::string_view name)
    {
      std::vector<fs::path> search;

      if (const char* path_env = std::getenv("PATH"))
      {
        std::stringstream path_stream{path_env};
        std::string entry;
        while (std::getline(path_stream, entry, ':'))
        {
          if (!entry.empty())
            search.emplace_back(entry);
        }
      }

      search.emplace_back("/usr/sbin");
      search.emplace_back("/sbin");
      search.emplace_back("/usr/bin");
      search.emplace_back("/bin");

      for (const auto& dir : search)
      {
        std::error_code ec;
        const fs::path candidate = dir / std::string{name};
        if (fs::exists(candidate, ec) && !ec)
          return candidate;
      }

      return std::nullopt;
    }

    CommandResult
    run_program(const std::vector<std::string>& argv)
    {
      CommandResult result;
      std::string error;
      auto proc = ProcessSupervisor::spawn(argv, true, false, &error);
      if (not proc)
      {
        result.error = std::move(error);
        return result;
      }

      result.launched = true;
      if (auto exit_code = proc->wait(kCommandTimeout))
      {
        result.exit_code = *exit_code;
      }
      else
      {
        std::string ignored;
        (void)proc->terminate(false, &ignored);
        (void)proc->wait(std::chrono::milliseconds{1000});
        result.error = "command timed out";
      }

      char ch = '\0';
      while (proc->read_output_char(ch))
        result.output.push_back(ch);
      proc->close_output();
      return result;
    }

    void
    ensure_system_notes(ExitSystemStatus& status)
    {
      if (not status.supported)
        status.notes.emplace_back("Linux exit automation is only supported on Linux hosts.");
      else if (not status.is_root)
        status.notes.emplace_back(
            "lokinet-webserver must run as root to configure ip_forward and iptables NAT.");
      else if (status.iptables_path.empty())
        status.notes.emplace_back("iptables was not found on this host.");
      else if (status.source_cidr.empty())
        status.notes.emplace_back(
            "Current config does not contain a valid IPv4 [network] ifaddr for exit NAT setup.");
      else if (status.active_interface.empty())
        status.notes.emplace_back(
            "Could not detect the default outbound interface. Provide one manually in the web UI.");
    }

    void
    populate_nat_rule_state(ExitSystemStatus& status)
    {
#ifdef __linux__
      status.nat_rule_checked = false;
      status.nat_rule_present = false;

      if (!status.supported || !status.is_root || status.iptables_path.empty()
          || status.source_cidr.empty() || status.active_interface.empty())
        return;

      auto check = run_program(
          {status.iptables_path,
           "-t",
           "nat",
           "-C",
           "POSTROUTING",
           "-s",
           status.source_cidr,
           "-o",
           status.active_interface,
           "-j",
           "MASQUERADE"});
      status.nat_rule_checked = true;
      if (not check.launched)
      {
        if (!check.error.empty())
          status.notes.push_back("iptables check failed: " + check.error);
        return;
      }

      if (check.exit_code == 0)
      {
        status.nat_rule_present = true;
        return;
      }

      if (check.exit_code != 1 && !trim_copy(check.output).empty())
        status.notes.push_back("iptables check failed: " + trim_copy(check.output));
#else
      (void)status;
#endif
    }

    bool
    enable_ipv4_forwarding(ExitSystemStatus& status)
    {
#ifdef __linux__
      std::ofstream out{"/proc/sys/net/ipv4/ip_forward", std::ios::trunc};
      if (!out.is_open())
      {
        status.notes.emplace_back("Failed to open /proc/sys/net/ipv4/ip_forward for writing.");
        return false;
      }
      out << "1\n";
      out.close();
      if (!out)
      {
        status.notes.emplace_back("Failed to enable IPv4 forwarding.");
        return false;
      }
      status.ipv4_forwarding_enabled = true;
      return true;
#else
      (void)status;
      return false;
#endif
    }

    bool
    ensure_nat_rule(ExitSystemStatus& status)
    {
#ifdef __linux__
      if (status.nat_rule_present)
        return true;

      auto add = run_program(
          {status.iptables_path,
           "-t",
           "nat",
           "-A",
           "POSTROUTING",
           "-s",
           status.source_cidr,
           "-o",
           status.active_interface,
           "-j",
           "MASQUERADE"});
      if (not add.launched)
      {
        status.notes.push_back("Failed to launch iptables: " + add.error);
        return false;
      }
      if (add.exit_code != 0)
      {
        if (!trim_copy(add.output).empty())
          status.notes.push_back("iptables add failed: " + trim_copy(add.output));
        else
          status.notes.emplace_back("iptables add failed.");
        return false;
      }

      status.nat_rule_present = true;
      return true;
#else
      (void)status;
      return false;
#endif
    }

  }  // namespace

  std::string_view
  node_mode_name(NodeMode mode)
  {
    switch (mode)
    {
      case NodeMode::exit_node:
        return "ExitNode";
      case NodeMode::client:
      default:
        return "Client";
    }
  }

  std::optional<NodeMode>
  parse_node_mode(std::string_view value)
  {
    const auto lower = lower_copy(trim_copy(std::string{value}));
    if (lower == "client")
      return NodeMode::client;
    if (lower == "exitnode" || lower == "exit_node" || lower == "exit-node")
      return NodeMode::exit_node;
    return std::nullopt;
  }

  NodeModeConfig
  inspect_node_mode(std::string_view content)
  {
    NodeModeConfig config;
    const auto network_exit = read_ini_value(content, "network", "exit");
    const auto router_exit = read_ini_value(content, "router", "exit");
    if (is_truthy_value(network_exit) || is_truthy_value(router_exit))
      config.mode = NodeMode::exit_node;

    config.keyfile = read_ini_value(content, "network", "keyfile");
    config.ifaddr = read_ini_value(content, "network", "ifaddr");
    config.has_reachable = has_ini_key(content, "network", "reachable");
    if (config.has_reachable)
      config.reachable = is_truthy_value(read_ini_value(content, "network", "reachable"));
    return config;
  }

  NodeModeChangeResult
  configure_node_mode(std::string_view content, NodeMode mode)
  {
    NodeModeChangeResult result;
    result.content = std::string{content};

    if (mode == NodeMode::exit_node)
    {
      if (upsert_ini_value(result.content, "network", "exit", "true"))
        result.changes.emplace_back("Set [network] exit=true");

      if (has_ini_key(result.content, "router", "exit")
          && upsert_ini_value(result.content, "router", "exit", "true"))
        result.changes.emplace_back("Set [router] exit=true");

      if (trim_copy(read_ini_value(result.content, "network", "keyfile")).empty()
          && upsert_ini_value(result.content, "network", "keyfile", default_exit_keyfile(result.content)))
        result.changes.emplace_back("Added [network] keyfile for ExitNode identity");

      if (trim_copy(read_ini_value(result.content, "network", "ifaddr")).empty()
          && upsert_ini_value(result.content, "network", "ifaddr", kDefaultExitIfaddr))
        result.changes.emplace_back("Added [network] ifaddr for exit routing");

      if (upsert_ini_value(result.content, "network", "reachable", "true"))
        result.changes.emplace_back("Ensured [network] reachable=true");
    }
    else
    {
      if (upsert_ini_value(result.content, "network", "exit", "false"))
        result.changes.emplace_back("Set [network] exit=false");

      if (has_ini_key(result.content, "router", "exit")
          && upsert_ini_value(result.content, "router", "exit", "false"))
        result.changes.emplace_back("Set [router] exit=false");
    }

    result.config = inspect_node_mode(result.content);
    return result;
  }

  ExitSystemStatus
  inspect_exit_system(std::string_view content)
  {
    ExitSystemStatus status;
    const auto config = inspect_node_mode(content);
    status.mode = config.mode;
    status.keyfile = config.keyfile;
    status.ifaddr = config.ifaddr;
    status.source_cidr = ipv4_source_cidr_for_ifaddr(config.ifaddr).value_or("");

#ifdef __linux__
    status.supported = true;
    status.is_root = ::geteuid() == 0;

    std::ifstream in{"/proc/sys/net/ipv4/ip_forward"};
    std::string line;
    if (in.is_open() && std::getline(in, line))
      status.ipv4_forwarding_enabled = trim_copy(line) == "1";

    status.detected_interface = detect_default_outbound_interface().value_or("");
    status.active_interface = status.detected_interface;
    if (auto iptables = find_program("iptables"))
      status.iptables_path = iptables->string();

    populate_nat_rule_state(status);
    status.can_apply = status.supported && status.is_root && !status.iptables_path.empty()
        && !status.source_cidr.empty() && !status.active_interface.empty();
#else
    status.supported = false;
#endif

    ensure_system_notes(status);
    status.applied = status.ipv4_forwarding_enabled && status.nat_rule_present;
    return status;
  }

  ExitSystemStatus
  apply_exit_system(std::string_view content, std::optional<std::string> outbound_interface)
  {
    auto status = inspect_exit_system(content);
    if (outbound_interface)
    {
      status.active_interface = trim_copy(*outbound_interface);
      status.notes.clear();
      status.can_apply = status.supported && status.is_root && !status.iptables_path.empty()
          && !status.source_cidr.empty() && !status.active_interface.empty();
      populate_nat_rule_state(status);
      ensure_system_notes(status);
    }

    if (status.mode != NodeMode::exit_node)
    {
      status.notes.emplace_back("Current config is not in ExitNode mode.");
      return status;
    }

    if (!status.can_apply)
      return status;

    if (!status.ipv4_forwarding_enabled && !enable_ipv4_forwarding(status))
      return status;

    populate_nat_rule_state(status);
    if (!ensure_nat_rule(status))
      return status;

    status.applied = status.ipv4_forwarding_enabled && status.nat_rule_present;
    return status;
  }

  nlohmann::json
  to_json(const NodeModeConfig& config)
  {
    return nlohmann::json{
        {"mode", std::string{node_mode_name(config.mode)}},
        {"keyfile", config.keyfile},
        {"ifaddr", config.ifaddr},
        {"reachable", config.reachable},
        {"has_reachable", config.has_reachable},
    };
  }

  nlohmann::json
  to_json(const ExitSystemStatus& status)
  {
    return nlohmann::json{
        {"mode", std::string{node_mode_name(status.mode)}},
        {"supported", status.supported},
        {"is_root", status.is_root},
        {"can_apply", status.can_apply},
        {"ipv4_forwarding_enabled", status.ipv4_forwarding_enabled},
        {"nat_rule_checked", status.nat_rule_checked},
        {"nat_rule_present", status.nat_rule_present},
        {"applied", status.applied},
        {"detected_interface", status.detected_interface},
        {"active_interface", status.active_interface},
        {"keyfile", status.keyfile},
        {"ifaddr", status.ifaddr},
        {"source_cidr", status.source_cidr},
        {"iptables_path", status.iptables_path},
        {"notes", status.notes},
    };
  }

}  // namespace lokinet::webserver
