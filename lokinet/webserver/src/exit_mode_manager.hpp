#pragma once

#include <filesystem>
#include <optional>
#include <string>
#include <string_view>
#include <vector>

#include <nlohmann/json.hpp>

namespace lokinet::webserver
{
  enum class NodeMode
  {
    client,
    exit_node,
  };

  struct NodeModeConfig
  {
    NodeMode mode = NodeMode::client;
    std::string keyfile;
    std::string ifaddr;
    bool reachable = true;
    bool has_reachable = false;
  };

  struct NodeModeChangeResult
  {
    NodeModeConfig config;
    std::string content;
    std::vector<std::string> changes;
  };

  struct ExitSystemStatus
  {
    NodeMode mode = NodeMode::client;
    bool supported = false;
    bool is_root = false;
    bool can_apply = false;
    bool ipv4_forwarding_enabled = false;
    bool nat_rule_checked = false;
    bool nat_rule_present = false;
    bool applied = false;
    std::string detected_interface;
    std::string active_interface;
    std::string keyfile;
    std::string ifaddr;
    std::string source_cidr;
    std::string iptables_path;
    std::vector<std::string> notes;
  };

  std::string_view
  node_mode_name(NodeMode mode);

  std::optional<NodeMode>
  parse_node_mode(std::string_view value);

  NodeModeConfig
  inspect_node_mode(std::string_view content);

  NodeModeChangeResult
  configure_node_mode(std::string_view content, NodeMode mode);

  ExitSystemStatus
  inspect_exit_system(std::string_view content);

  ExitSystemStatus
  apply_exit_system(
      std::string_view content, std::optional<std::string> outbound_interface = std::nullopt);

  nlohmann::json
  to_json(const NodeModeConfig& config);

  nlohmann::json
  to_json(const ExitSystemStatus& status);

}  // namespace lokinet::webserver
