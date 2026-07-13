#include "managed_exit_runtime.hpp"

#include <cpr/cpr.h>

#include <fmt/core.h>
#include <openssl/hmac.h>
#include <openssl/sha.h>

#include <array>
#include <cstdlib>
#include <fstream>
#include <iomanip>
#include <sstream>
#include <stdexcept>

using json = nlohmann::json;

namespace lokinet::webserver
{
  namespace
  {
    constexpr std::string_view kManagedEndpoint = "default";
    constexpr std::chrono::milliseconds kRequestTimeout{3000};

    std::string
    now_iso()
    {
      using namespace std::chrono;
      const auto now = system_clock::now();
      const auto millis = duration_cast<milliseconds>(now.time_since_epoch()) % 1000;
      const auto time = system_clock::to_time_t(now);
      std::tm tm = *std::gmtime(&time);
      std::ostringstream stream;
      stream << std::put_time(&tm, "%Y-%m-%dT%H:%M:%S") << '.'
             << std::setw(3) << std::setfill('0') << millis.count() << 'Z';
      return stream.str();
    }

    int64_t
    now_ms()
    {
      return std::chrono::duration_cast<std::chrono::milliseconds>(
                 std::chrono::system_clock::now().time_since_epoch())
          .count();
    }

    std::string
    trim_copy(std::string value)
    {
      while (not value.empty() && std::isspace(static_cast<unsigned char>(value.front())))
        value.erase(value.begin());
      while (not value.empty() && std::isspace(static_cast<unsigned char>(value.back())))
        value.pop_back();
      return value;
    }

    std::string
    to_hex(const unsigned char* data, size_t len)
    {
      std::ostringstream stream;
      stream << std::hex << std::setfill('0');
      for (size_t i = 0; i < len; ++i)
        stream << std::setw(2) << static_cast<int>(data[i]);
      return stream.str();
    }

    std::string
    sha256_hex(std::string_view value)
    {
      std::array<unsigned char, SHA256_DIGEST_LENGTH> digest{};
      SHA256(
          reinterpret_cast<const unsigned char*>(value.data()),
          value.size(),
          digest.data());
      return to_hex(digest.data(), digest.size());
    }

    std::string
    hmac_sha256_hex(std::string_view secret, std::string_view value)
    {
      std::array<unsigned char, EVP_MAX_MD_SIZE> digest{};
      unsigned int len = 0;
      HMAC(
          EVP_sha256(),
          secret.data(),
          static_cast<int>(secret.size()),
          reinterpret_cast<const unsigned char*>(value.data()),
          value.size(),
          digest.data(),
          &len);
      return to_hex(digest.data(), len);
    }

    std::string
    signature_payload(
        std::string_view method,
        std::string_view path,
        std::string_view timestamp,
        std::string_view body_sha256)
    {
      return fmt::format("{}\n{}\n{}\n{}", method, path, timestamp, body_sha256);
    }

    cpr::Header
    signed_headers(
        std::string_view method,
        std::string_view path,
        const std::string& body,
        std::string_view secret)
    {
      cpr::Header headers{
          {"Accept", "application/json"},
          {"Content-Type", "application/json"},
      };

      if (secret.empty())
        return headers;

      const auto timestamp = std::to_string(now_ms());
      const auto body_sha256 = sha256_hex(body);
      headers["x-dispatch-timestamp"] = timestamp;
      headers["x-dispatch-content-sha256"] = body_sha256;
      headers["x-dispatch-signature"] =
          hmac_sha256_hex(secret, signature_payload(method, path, timestamp, body_sha256));
      return headers;
    }

    std::string
    normalize_base_url(std::string value)
    {
      while (!value.empty() && value.back() == '/')
        value.pop_back();
      return value;
    }

    json
    request_json(
        std::string_view base_url,
        std::string_view method,
        std::string_view path,
        std::optional<json> payload,
        std::string_view secret,
        std::chrono::milliseconds timeout = kRequestTimeout)
    {
      const std::string url = fmt::format("{}{}", normalize_base_url(std::string{base_url}), path);
      const std::string body = payload ? payload->dump() : std::string{};
      const auto headers = signed_headers(method, path, body, secret);

      cpr::Response response;
      const auto timeout_ms = static_cast<int32_t>(timeout.count());
      if (method == "GET")
        response = cpr::Get(cpr::Url{url}, headers, cpr::Timeout{timeout_ms});
      else if (method == "POST")
        response = cpr::Post(
            cpr::Url{url}, headers, cpr::Body{body}, cpr::Timeout{timeout_ms});
      else if (method == "PUT")
        response = cpr::Put(
            cpr::Url{url}, headers, cpr::Body{body}, cpr::Timeout{timeout_ms});
      else
        throw std::runtime_error(fmt::format("unsupported HTTP method {}", method));

      if (response.error.code != cpr::ErrorCode::OK)
        throw std::runtime_error(response.error.message);

      json parsed = json::object();
      if (!response.text.empty())
      {
        try
        {
          parsed = json::parse(response.text);
        }
        catch (const std::exception& ex)
        {
          throw std::runtime_error(fmt::format("invalid JSON response: {}", ex.what()));
        }
      }

      if (response.status_code < 200 || response.status_code >= 300)
      {
        if (parsed.contains("error") && parsed["error"].is_string())
          throw std::runtime_error(parsed["error"].get<std::string>());
        throw std::runtime_error(fmt::format("HTTP {}", response.status_code));
      }

      return parsed;
    }

    std::string
    rpc_error_message(const json& reply)
    {
      if (!reply.is_object() || !reply.contains("error") || reply["error"].is_null())
        return {};
      if (reply["error"].is_string())
        return reply["error"].get<std::string>();
      return reply["error"].dump();
    }

    bool
    rpc_succeeded(const std::optional<json>& reply, std::string* error = nullptr)
    {
      if (!reply)
      {
        if (error && error->empty())
          *error = "rpc failed";
        return false;
      }

      const auto rpc_error = rpc_error_message(*reply);
      if (!rpc_error.empty())
      {
        if (error)
          *error = rpc_error;
        return false;
      }

      return true;
    }

    std::string
    hash_id(const std::vector<std::string>& parts)
    {
      SHA256_CTX ctx;
      SHA256_Init(&ctx);
      for (const auto& part : parts)
      {
        SHA256_Update(&ctx, part.data(), part.size());
        static constexpr char pipe = '|';
        SHA256_Update(&ctx, &pipe, 1);
      }
      std::array<unsigned char, SHA256_DIGEST_LENGTH> digest{};
      SHA256_Final(digest.data(), &ctx);
      auto value = to_hex(digest.data(), digest.size());
      value.resize(40);
      return value;
    }

    std::string
    counter_key(
        std::string_view subscription_id,
        std::string_view token_id,
        std::string_view session_id)
    {
      return fmt::format("{}|{}|{}", subscription_id, token_id, session_id);
    }

    std::string
    enforcement_key(std::string_view subscription_id, std::string_view token_id)
    {
      return fmt::format("{}|{}", subscription_id, token_id);
    }

    uint64_t
    json_u64(const json& item, std::string_view key)
    {
      if (!item.contains(key))
        return 0;
      if (item[key].is_number_unsigned())
        return item[key].get<uint64_t>();
      if (item[key].is_number_integer())
        return static_cast<uint64_t>(std::max<int64_t>(0, item[key].get<int64_t>()));
      return 0;
    }

    int
    positive_int_env(std::string_view name, int fallback)
    {
      if (const char* raw = std::getenv(std::string{name}.c_str()))
      {
        try
        {
          const auto parsed = std::stoi(raw);
          if (parsed > 0)
            return parsed;
        }
        catch (...)
        {}
      }
      return fallback;
    }
  }  // namespace

  void
  to_json(json& j, const ManagedExitConfig& config)
  {
    j = json{{"registered", config.registered},
             {"dispatch_control_url", config.dispatch_control_url},
             {"dispatch_api_url", config.dispatch_control_url},
             {"traffic_server_url", config.traffic_server_url},
             {"node_id", config.node_id},
             {"name", config.name},
             {"region", config.region},
             {"exit", config.exit},
             {"range", config.range},
             {"priority", config.priority},
             {"node_pool_id", config.node_pool_id ? json(*config.node_pool_id) : json(nullptr)}};
  }

  void
  to_json(json& j, const ManagedExitRuntimeSnapshot& snapshot)
  {
    j = json{{"configured", snapshot.configured},
             {"registered", snapshot.registered},
             {"exit_mode", snapshot.exit_mode},
             {"active", snapshot.active},
             {"cached_bindings", snapshot.cached_bindings},
             {"known_subscriptions", snapshot.known_subscriptions},
             {"tracked_counters", snapshot.tracked_counters},
             {"tracked_enforcements", snapshot.tracked_enforcements},
             {"last_session_count", snapshot.last_session_count},
             {"last_usage_reports", snapshot.last_usage_reports},
             {"last_policy_count", snapshot.last_policy_count},
             {"last_kick_count", snapshot.last_kick_count},
             {"last_registration_at", snapshot.last_registration_at.empty() ? json(nullptr)
                                                                             : json(snapshot.last_registration_at)},
             {"last_heartbeat_at", snapshot.last_heartbeat_at.empty() ? json(nullptr)
                                                                       : json(snapshot.last_heartbeat_at)},
             {"last_usage_upload_at", snapshot.last_usage_upload_at.empty() ? json(nullptr)
                                                                             : json(snapshot.last_usage_upload_at)},
             {"last_policy_sync_at", snapshot.last_policy_sync_at.empty() ? json(nullptr)
                                                                           : json(snapshot.last_policy_sync_at)},
             {"last_kick_sync_at", snapshot.last_kick_sync_at.empty() ? json(nullptr)
                                                                       : json(snapshot.last_kick_sync_at)},
             {"last_error", snapshot.last_error.empty() ? json(nullptr) : json(snapshot.last_error)}};
  }

  ManagedExitRuntime::ManagedExitRuntime(
      std::string rpc_addr,
      std::filesystem::path state_path,
      std::string internal_shared_secret)
      : m_rpc_addr{std::move(rpc_addr)}
      , m_state_path{std::move(state_path)}
      , m_internal_shared_secret{std::move(internal_shared_secret)}
      , m_poll_interval{
            std::chrono::milliseconds{positive_int_env("DISPATCH_MANAGED_EXIT_POLL_INTERVAL_MS", 5000)}}
      , m_kick_pull_limit{positive_int_env("DISPATCH_MANAGED_EXIT_KICK_PULL_LIMIT", 100)}
  {
    load_state();
    m_thread = std::thread{[this] { run(); }};
  }

  ManagedExitRuntime::~ManagedExitRuntime()
  {
    {
      std::lock_guard lock{m_mutex};
      m_stop = true;
      m_cv.notify_all();
    }
    if (m_thread.joinable())
      m_thread.join();
    save_state();
  }

  void
  ManagedExitRuntime::update_config(ManagedExitConfig config, bool exit_mode)
  {
    std::lock_guard lock{m_mutex};
    m_config = std::move(config);
    m_exit_mode = exit_mode;
    m_snapshot.configured = !m_config.node_id.empty() && !m_config.exit.empty()
        && !m_config.traffic_server_url.empty() && !m_config.dispatch_control_url.empty();
    m_snapshot.registered = m_config.registered;
    m_snapshot.exit_mode = m_exit_mode;
    if (!should_run_locked())
      m_snapshot.active = false;
    m_cv.notify_all();
  }

  ManagedExitRuntimeSnapshot
  ManagedExitRuntime::snapshot() const
  {
    std::lock_guard lock{m_mutex};
    auto snapshot = m_snapshot;
    snapshot.cached_bindings = m_live_binding_cache.size();
    snapshot.known_subscriptions = m_known_subscription_ids.size();
    snapshot.tracked_counters = m_counters.size();
    snapshot.tracked_enforcements = m_enforcements.size();
    return snapshot;
  }

  void
  ManagedExitRuntime::note_registration_result(bool registered, std::string error)
  {
    std::lock_guard lock{m_mutex};
    m_config.registered = registered;
    m_snapshot.registered = registered;
    if (registered)
      m_snapshot.last_registration_at = now_iso();
    if (!error.empty())
      m_snapshot.last_error = std::move(error);
    m_cv.notify_all();
  }

  bool
  ManagedExitRuntime::should_run_locked() const
  {
    return m_config.registered && m_exit_mode && !m_config.traffic_server_url.empty()
        && !m_config.node_id.empty();
  }

  void
  ManagedExitRuntime::run()
  {
    while (true)
    {
      {
        std::unique_lock lock{m_mutex};
        if (m_stop)
          return;
        if (!should_run_locked())
        {
          m_snapshot.active = false;
          m_cv.wait_for(lock, m_poll_interval, [this] { return m_stop || should_run_locked(); });
          if (m_stop)
            return;
        }
      }

      try
      {
        cycle();
        std::lock_guard lock{m_mutex};
        m_snapshot.active = true;
        if (m_snapshot.last_error == "runtime idle")
          m_snapshot.last_error.clear();
      }
      catch (const std::exception& ex)
      {
        std::lock_guard lock{m_mutex};
        m_snapshot.active = false;
        m_snapshot.last_error = ex.what();
      }
      catch (...)
      {
        std::lock_guard lock{m_mutex};
        m_snapshot.active = false;
        m_snapshot.last_error = "managed exit runtime failed";
      }

      save_state();

      std::unique_lock lock{m_mutex};
      if (m_cv.wait_for(lock, m_poll_interval, [this] { return m_stop; }))
        return;
    }
  }

  void
  ManagedExitRuntime::load_state()
  {
    std::lock_guard lock{m_mutex};
    if (!std::filesystem::exists(m_state_path))
      return;

    try
    {
      std::ifstream in{m_state_path};
      json parsed;
      in >> parsed;

      if (parsed.contains("counters") && parsed["counters"].is_object())
      {
        for (auto itr = parsed["counters"].begin(); itr != parsed["counters"].end(); ++itr)
        {
          const auto& item = itr.value();
          m_counters[itr.key()] = CounterState{
              .tx_total = item.value("tx_total", uint64_t{0}),
              .rx_total = item.value("rx_total", uint64_t{0}),
              .last_observed_at = item.value("last_observed_at", std::string{}),
              .last_reported_at = item.value("last_reported_at", std::string{}),
          };
        }
      }

      if (parsed.contains("enforcements") && parsed["enforcements"].is_object())
      {
        for (auto itr = parsed["enforcements"].begin(); itr != parsed["enforcements"].end(); ++itr)
        {
          const auto& item = itr.value();
          m_enforcements[itr.key()] = EnforcementState{
              .policy_version = item.value("policy_version", int64_t{0}),
              .status = item.value("status", std::string{}),
              .reason = item.value("reason", std::string{}),
              .enforced_at = item.value("enforced_at", std::string{}),
          };
        }
      }
    }
    catch (...)
    {}
  }

  void
  ManagedExitRuntime::save_state() const
  {
    std::lock_guard lock{m_mutex};
    json counters = json::object();
    for (const auto& [key, value] : m_counters)
    {
      counters[key] = json{{"tx_total", value.tx_total},
                           {"rx_total", value.rx_total},
                           {"last_observed_at", value.last_observed_at},
                           {"last_reported_at", value.last_reported_at}};
    }

    json enforcements = json::object();
    for (const auto& [key, value] : m_enforcements)
    {
      enforcements[key] = json{{"policy_version", value.policy_version},
                               {"status", value.status},
                               {"reason", value.reason},
                               {"enforced_at", value.enforced_at}};
    }

    json state{{"schema_version", 1}, {"counters", counters}, {"enforcements", enforcements}};

    try
    {
      if (const auto parent = m_state_path.parent_path(); !parent.empty())
        std::filesystem::create_directories(parent);
      const auto tmp_path = m_state_path.string() + ".tmp";
      std::ofstream out{tmp_path, std::ios::trunc};
      out << state.dump(2);
      out.close();
      std::filesystem::rename(tmp_path, m_state_path);
    }
    catch (...)
    {}
  }

  std::vector<ManagedExitRuntime::SessionRecord>
  ManagedExitRuntime::collect_sessions() const
  {
    const auto reply = omq_request(
        m_rpc_addr,
        "llarp.exit_sessions",
        json{{"endpoint", std::string{kManagedEndpoint}}});
    if (!reply)
      throw std::runtime_error("llarp.exit_sessions failed");

    std::vector<SessionRecord> sessions;
    try
    {
      const auto& values = reply->at("result").at("sessions");
      if (!values.is_array())
        return sessions;

      for (const auto& item : values)
      {
        if (!item.is_object())
          continue;
        const auto token_id = item.value("tokenID", std::string{});
        const auto session_id = item.value("sessionID", std::string{});
        if (token_id.empty() || session_id.empty())
          continue;

        sessions.push_back(SessionRecord{
            .token_id = token_id,
            .session_id = session_id,
            .auth_type = item.value("authType", std::string{"token"}),
            .client_identity = item.value("remote", std::string{}),
            .tx_bytes = json_u64(item, "txBytes"),
            .rx_bytes = json_u64(item, "rxBytes"),
        });
      }
    }
    catch (const std::exception& ex)
    {
      throw std::runtime_error(fmt::format("invalid exit session payload: {}", ex.what()));
    }

    return sessions;
  }

  std::optional<ManagedExitRuntime::Binding>
  ManagedExitRuntime::lookup_binding(const std::string& token_id)
  {
    {
      std::lock_guard lock{m_mutex};
      const auto itr = m_live_binding_cache.find(token_id);
      if (itr != m_live_binding_cache.end())
        return itr->second;
    }

    ManagedExitConfig config;
    {
      std::lock_guard lock{m_mutex};
      config = m_config;
    }

    const auto path = fmt::format("/internal/tokens/{}/binding", token_id);
    json reply;
    try
    {
      reply = request_json(
          config.traffic_server_url, "GET", path, std::nullopt, m_internal_shared_secret);
    }
    catch (const std::exception& ex)
    {
      if (std::string_view{ex.what()}.find("token binding not found") != std::string_view::npos)
        return std::nullopt;
      throw;
    }

    if (!reply.contains("binding") || !reply["binding"].is_object())
      return std::nullopt;

    const auto& binding = reply["binding"];
    Binding resolved{
        .subscription_id = binding.value("subscription_id", std::string{}),
        .token_id = binding.value("token_id", std::string{}),
        .wallet_address = binding.value("wallet_address", std::string{}),
        .auth_type = binding.value("auth_type", std::string{"token"}),
    };

    if (resolved.subscription_id.empty() || resolved.token_id.empty()
        || resolved.wallet_address.empty())
      return std::nullopt;

    remember_binding(resolved);
    return resolved;
  }

  void
  ManagedExitRuntime::remember_binding(const Binding& binding)
  {
    std::lock_guard lock{m_mutex};
    m_live_binding_cache[binding.token_id] = binding;
    m_known_subscription_ids.insert(binding.subscription_id);
  }

  void
  ManagedExitRuntime::report_usage(const std::vector<SessionRecord>& sessions)
  {
    ManagedExitConfig config;
    {
      std::lock_guard lock{m_mutex};
      config = m_config;
      m_snapshot.last_session_count = static_cast<int>(sessions.size());
      m_snapshot.last_usage_reports = 0;
    }

    const auto observed_at = now_iso();
    int uploaded = 0;

    for (const auto& session : sessions)
    {
      auto maybe_binding = lookup_binding(session.token_id);
      if (!maybe_binding)
        continue;
      const auto& binding = *maybe_binding;

      const auto key = counter_key(binding.subscription_id, session.token_id, session.session_id);
      std::optional<CounterState> previous;
      {
        std::lock_guard lock{m_mutex};
        if (const auto itr = m_counters.find(key); itr != m_counters.end())
          previous = itr->second;
        m_known_subscription_ids.insert(binding.subscription_id);
      }

      const auto tx_total = session.tx_bytes;
      const auto rx_total = session.rx_bytes;
      const auto tx_delta =
          previous ? (tx_total >= previous->tx_total ? tx_total - previous->tx_total : uint64_t{0})
                   : tx_total;
      const auto rx_delta =
          previous ? (rx_total >= previous->rx_total ? rx_total - previous->rx_total : uint64_t{0})
                   : rx_total;
      const auto total_delta = tx_delta + rx_delta;

      if (total_delta == 0)
      {
        std::lock_guard lock{m_mutex};
        auto& counter = m_counters[key];
        counter.tx_total = tx_total;
        counter.rx_total = rx_total;
        counter.last_observed_at = observed_at;
        counter.last_reported_at = observed_at;
        continue;
      }

      const auto report_id = hash_id(
          {config.node_id,
           binding.subscription_id,
           session.token_id,
           session.session_id,
           std::to_string(tx_total),
           std::to_string(rx_total)});

      const auto payload = json{
          {"schema_version", 1},
          {"report_id", report_id},
          {"exit_node_id", config.node_id},
          {"binding_id", nullptr},
          {"subscription_id", binding.subscription_id},
          {"token_id", session.token_id},
          {"wallet_address", binding.wallet_address},
          {"session_id", session.session_id},
          {"client_identity", session.client_identity.empty() ? json(nullptr) : json(session.client_identity)},
          {"auth_type", binding.auth_type.empty() ? session.auth_type : binding.auth_type},
          {"window_started_at",
           previous && !previous->last_observed_at.empty() ? previous->last_observed_at
                                                           : observed_at},
          {"window_ended_at", observed_at},
          {"tx_bytes_delta", tx_delta},
          {"rx_bytes_delta", rx_delta},
          {"total_bytes_delta", total_delta},
      };

      try
      {
        (void)request_json(
            config.traffic_server_url,
            "POST",
            "/internal/usage/report",
            payload,
            m_internal_shared_secret);
      }
      catch (const std::exception&)
      {
        continue;
      }

      ++uploaded;
      {
        std::lock_guard lock{m_mutex};
        auto& counter = m_counters[key];
        counter.tx_total = tx_total;
        counter.rx_total = rx_total;
        counter.last_observed_at = observed_at;
        counter.last_reported_at = observed_at;
        m_snapshot.last_usage_upload_at = observed_at;
      }
    }

    std::lock_guard lock{m_mutex};
    m_snapshot.last_usage_reports = uploaded;
  }

  void
  ManagedExitRuntime::fetch_and_apply_policies()
  {
    ManagedExitConfig config;
    std::set<std::string> subscription_ids;
    {
      std::lock_guard lock{m_mutex};
      config = m_config;
      subscription_ids = m_known_subscription_ids;
      m_snapshot.last_policy_count = 0;
    }

    int fetched = 0;
    for (const auto& subscription_id : subscription_ids)
    {
      const auto path = fmt::format("/internal/policy/{}", subscription_id);
      json snapshot;
      try
      {
        snapshot = request_json(
            config.traffic_server_url, "GET", path, std::nullopt, m_internal_shared_secret);
      }
      catch (const std::exception&)
      {
        continue;
      }

      ++fetched;
      if (!snapshot.contains("token_policies") || !snapshot["token_policies"].is_array())
        continue;

      const auto version = snapshot.value("version", int64_t{0});
      for (const auto& item : snapshot["token_policies"])
      {
        if (!item.is_object())
          continue;

        const auto token_id = item.value("token_id", std::string{});
        const auto policy_subscription_id = item.value("subscription_id", std::string{});
        const auto status = item.value("status", std::string{});
        const auto reason = item.value("reason", std::string{status});
        const auto kick_existing = item.value("kick_existing_sessions", false);
        if (token_id.empty() || policy_subscription_id.empty())
          continue;
        if (status == "active" && !kick_existing)
          continue;

        const auto key = enforcement_key(policy_subscription_id, token_id);
        {
          std::lock_guard lock{m_mutex};
          if (const auto itr = m_enforcements.find(key); itr != m_enforcements.end())
          {
            if (itr->second.policy_version == version && itr->second.status == status
                && itr->second.reason == reason)
              continue;
          }
        }

        const auto result = omq_request(
            m_rpc_addr,
            "llarp.exit_kick",
            json{{"endpoint", std::string{kManagedEndpoint}}, {"token_id", token_id}});
        if (!rpc_succeeded(result))
          continue;

        std::lock_guard lock{m_mutex};
        m_enforcements[key] = EnforcementState{
            .policy_version = version,
            .status = status,
            .reason = reason,
            .enforced_at = now_iso(),
        };
      }
    }

    std::lock_guard lock{m_mutex};
    m_snapshot.last_policy_count = fetched;
    if (fetched > 0)
      m_snapshot.last_policy_sync_at = now_iso();
  }

  void
  ManagedExitRuntime::fetch_and_apply_kicks()
  {
    ManagedExitConfig config;
    {
      std::lock_guard lock{m_mutex};
      config = m_config;
      m_snapshot.last_kick_count = 0;
    }

    const auto path =
        fmt::format("/internal/kicks/pull/{}?limit={}", config.node_id, m_kick_pull_limit);
    json reply;
    try
    {
      reply = request_json(
          config.traffic_server_url, "GET", path, std::nullopt, m_internal_shared_secret);
    }
    catch (const std::exception&)
    {
      return;
    }

    if (!reply.contains("directives") || !reply["directives"].is_array())
      return;

    std::vector<int64_t> ack_ids;
    for (const auto& directive : reply["directives"])
    {
      if (!directive.is_object())
        continue;
      const auto directive_id = directive.value("directive_id", int64_t{0});
      const auto token_id = directive.value("token_id", std::string{});
      json payload{{"endpoint", std::string{kManagedEndpoint}}};
      if (!token_id.empty())
        payload["token_id"] = token_id;
      if (directive.contains("session_ids") && directive["session_ids"].is_array()
          && !directive["session_ids"].empty())
        payload["session_ids"] = directive["session_ids"];
      if (!payload.contains("token_id") && !payload.contains("session_ids"))
        continue;

      const auto result = omq_request(m_rpc_addr, "llarp.exit_kick", payload);
      if (!rpc_succeeded(result))
        continue;
      if (directive_id > 0)
        ack_ids.push_back(directive_id);
    }

    if (!ack_ids.empty())
    {
      json ack_payload{{"directive_ids", ack_ids}};
      try
      {
        (void)request_json(
            config.traffic_server_url,
            "POST",
            "/internal/kicks/ack",
            ack_payload,
            m_internal_shared_secret);
      }
      catch (const std::exception&)
      {}
    }

    std::lock_guard lock{m_mutex};
    m_snapshot.last_kick_count = static_cast<int>(ack_ids.size());
    m_snapshot.last_kick_sync_at = now_iso();
  }

  void
  ManagedExitRuntime::send_heartbeat()
  {
    ManagedExitConfig config;
    {
      std::lock_guard lock{m_mutex};
      config = m_config;
    }

    if (config.dispatch_control_url.empty() || config.node_id.empty())
      return;

    const auto path = fmt::format("/internal/exit-nodes/{}/heartbeat", config.node_id);
    (void)request_json(
        config.dispatch_control_url, "POST", path, json::object(), m_internal_shared_secret);

    std::lock_guard lock{m_mutex};
    m_snapshot.last_heartbeat_at = now_iso();
  }

  void
  ManagedExitRuntime::cycle()
  {
    const auto sessions = collect_sessions();
    report_usage(sessions);
    fetch_and_apply_policies();
    fetch_and_apply_kicks();
    send_heartbeat();
  }
}  // namespace lokinet::webserver
