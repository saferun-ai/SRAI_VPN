#pragma once

#include <chrono>
#include <condition_variable>
#include <cstdint>
#include <filesystem>
#include <map>
#include <mutex>
#include <optional>
#include <set>
#include <string>
#include <string_view>
#include <thread>
#include <vector>

#include <nlohmann/json.hpp>

namespace lokinet::webserver
{
  struct ManagedExitConfig
  {
    bool registered = false;
    std::string dispatch_control_url;
    std::string traffic_server_url;
    std::string node_id;
    std::string name;
    std::string region;
    std::string exit;
    std::string range = "0.0.0.0/0";
    int priority = 100;
    std::optional<std::string> node_pool_id = std::nullopt;
  };

  struct ManagedExitRuntimeSnapshot
  {
    bool configured = false;
    bool registered = false;
    bool exit_mode = false;
    bool active = false;
    size_t cached_bindings = 0;
    size_t known_subscriptions = 0;
    size_t tracked_counters = 0;
    size_t tracked_enforcements = 0;
    int last_session_count = 0;
    int last_usage_reports = 0;
    int last_policy_count = 0;
    int last_kick_count = 0;
    std::string last_registration_at;
    std::string last_heartbeat_at;
    std::string last_usage_upload_at;
    std::string last_policy_sync_at;
    std::string last_kick_sync_at;
    std::string last_error;
  };

  void
  to_json(nlohmann::json& json, const ManagedExitConfig& config);

  void
  to_json(nlohmann::json& json, const ManagedExitRuntimeSnapshot& snapshot);

  class ManagedExitRuntime
  {
   public:
    ManagedExitRuntime(
        std::string rpc_addr,
        std::filesystem::path state_path,
        std::string internal_shared_secret);
    ~ManagedExitRuntime();

    ManagedExitRuntime(const ManagedExitRuntime&) = delete;
    ManagedExitRuntime& operator=(const ManagedExitRuntime&) = delete;

    void update_config(ManagedExitConfig config, bool exit_mode);
    ManagedExitRuntimeSnapshot snapshot() const;
    void note_registration_result(bool registered, std::string error = {});

   private:
    struct Binding
    {
      std::string subscription_id;
      std::string token_id;
      std::string wallet_address;
      std::string auth_type;
    };

    struct SessionRecord
    {
      std::string token_id;
      std::string session_id;
      std::string auth_type;
      std::string client_identity;
      uint64_t tx_bytes = 0;
      uint64_t rx_bytes = 0;
    };

    struct CounterState
    {
      uint64_t tx_total = 0;
      uint64_t rx_total = 0;
      std::string last_observed_at;
      std::string last_reported_at;
    };

    struct EnforcementState
    {
      int64_t policy_version = 0;
      std::string status;
      std::string reason;
      std::string enforced_at;
    };

    void run();
    void cycle();
    void load_state();
    void save_state() const;
    std::vector<SessionRecord> collect_sessions() const;
    std::optional<Binding> lookup_binding(const std::string& token_id);
    void remember_binding(const Binding& binding);
    void report_usage(const std::vector<SessionRecord>& sessions);
    void fetch_and_apply_policies();
    void fetch_and_apply_kicks();
    void send_heartbeat();
    bool should_run_locked() const;

    std::string m_rpc_addr;
    std::filesystem::path m_state_path;
    std::string m_internal_shared_secret;
    std::chrono::milliseconds m_poll_interval{5000};
    int m_kick_pull_limit = 100;

    mutable std::mutex m_mutex;
    std::condition_variable m_cv;
    bool m_stop = false;
    ManagedExitConfig m_config;
    bool m_exit_mode = false;
    ManagedExitRuntimeSnapshot m_snapshot;
    std::thread m_thread;

    std::map<std::string, Binding> m_live_binding_cache;
    std::set<std::string> m_known_subscription_ids;
    std::map<std::string, CounterState> m_counters;
    std::map<std::string, EnforcementState> m_enforcements;
  };

  std::optional<nlohmann::json>
  omq_request(
      std::string_view rpc_address,
      std::string_view method,
      std::optional<nlohmann::json> args = std::nullopt);
}  // namespace lokinet::webserver
