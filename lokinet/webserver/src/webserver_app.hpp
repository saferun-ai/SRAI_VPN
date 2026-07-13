#pragma once

#include "http_types.hpp"
#include "managed_exit_runtime.hpp"
#include "process_supervisor.hpp"

#include <chrono>
#include <condition_variable>
#include <deque>
#include <filesystem>
#include <mutex>
#include <optional>
#include <string>
#include <string_view>
#include <thread>
#include <functional>
#include <unordered_map>
#include <vector>

#include <nlohmann/json.hpp>

namespace lokinet::webserver
{
  class LogBuffer
  {
   public:
    void push(std::string line);
    std::vector<std::string> snapshot() const;

   private:
    mutable std::mutex m_mutex;
    std::deque<std::string> m_lines;
  };

  class LokinetProcessManager
  {
   public:
    explicit LokinetProcessManager(LogBuffer& logs);
    ~LokinetProcessManager();

    bool start(const std::filesystem::path& binary, const std::filesystem::path& config);
    bool stop(std::string* error = nullptr);
    bool running();

   private:
    void start_reader();
    void stop_reader();

    LogBuffer& m_logs;
    ProcessSupervisor m_process;
    std::thread m_reader;
  };

  class IniStore
  {
   public:
    explicit IniStore(std::filesystem::path path);

    nlohmann::json read() const;
    bool write(const std::string& content);
    const std::filesystem::path& path() const;

   private:
    std::filesystem::path m_path;
  };

  class WebserverApp
  {
   public:
    WebserverApp(
        std::string rpc_addr,
        std::filesystem::path ini_path,
        std::filesystem::path lokinet_bin,
        std::string auth_user,
        std::string auth_password);
    ~WebserverApp();

    HttpResponse route(const HttpRequest& req);

   private:
    struct DispatchSubscriptionSyncResult;

    static std::optional<nlohmann::json> parse_json(const std::string& body);
    static HttpResponse json_ok(nlohmann::json body);
    static HttpResponse json_err(int status, std::string message);
    static std::string guess_content_type(const std::string& p);
    bool stop_lokinet(
        const std::function<std::optional<nlohmann::json>(
            std::string_view, std::optional<nlohmann::json>)>& rpc_json,
        std::string* error = nullptr);
    bool restart_lokinet(
        const std::function<std::optional<nlohmann::json>(
            std::string_view, std::optional<nlohmann::json>)>& rpc_json,
        std::string* error = nullptr,
        std::optional<std::string> outbound_interface = std::nullopt);
    bool is_authorized(const HttpRequest& req) const;
    bool has_valid_basic_auth(const HttpRequest& req) const;
    bool requires_internal_auth(const HttpRequest& req) const;
    bool has_valid_internal_auth(const HttpRequest& req) const;
    HttpResponse auth_required() const;
    HttpResponse internal_auth_required(std::string message) const;
    nlohmann::json get_config_schema(bool refresh);
    std::optional<nlohmann::json> build_config_schema() const;
    std::optional<HttpResponse> load_static(const std::string& path);
    void start_dispatch_sync_thread();
    void stop_dispatch_sync_thread();
    void wake_dispatch_sync_thread();
    void dispatch_sync_loop();
    DispatchSubscriptionSyncResult sync_dispatch_subscription_state(
        const std::function<std::optional<nlohmann::json>(
            std::string_view, std::optional<nlohmann::json>)>& rpc_json,
        nlohmann::json state) const;
    void refresh_managed_exit_runtime();

    std::string m_rpc_addr;
    std::string m_basic_auth_credentials;
    std::string m_internal_shared_secret;
    int64_t m_internal_auth_max_skew_ms = 300000;
    IniStore m_ini;
    IniStore m_dispatch_subscription;
    IniStore m_managed_exit_state;
    std::filesystem::path m_lokinet_bin;
    LogBuffer m_logs;
    LokinetProcessManager m_proc;
    ManagedExitRuntime m_managed_exit_runtime;
    mutable std::mutex m_dispatch_subscription_mutex;
    mutable std::mutex m_managed_exit_mutex;
    std::mutex m_dispatch_sync_mutex;
    std::condition_variable m_dispatch_sync_cv;
    bool m_dispatch_sync_stop = false;
    std::chrono::milliseconds m_dispatch_sync_startup_delay{1000};
    std::chrono::milliseconds m_dispatch_sync_interval{60000};
    std::thread m_dispatch_sync_thread;
    mutable std::mutex m_schema_mutex;
    std::optional<nlohmann::json> m_schema_cache;
  };
}  // namespace lokinet::webserver
