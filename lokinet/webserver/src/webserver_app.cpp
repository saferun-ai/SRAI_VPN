#include "webserver_app.hpp"
#include "exit_mode_manager.hpp"

#ifdef LOKINET_EMBED_WEBGUI
#include "embedded_webgui.hpp"
#endif

#include <cpr/cpr.h>
#include <llarp/config/config.hpp>

#include <fmt/core.h>
#include <nlohmann/json.hpp>
#include <openssl/crypto.h>
#include <openssl/hmac.h>
#include <openssl/sha.h>
#include <oxenc/base64.h>
#include <oxenmq/oxenmq.h>

#include <algorithm>
#include <array>
#include <atomic>
#include <cctype>
#include <cstdlib>
#include <ctime>
#include <fstream>
#include <functional>
#include <future>
#include <iomanip>
#include <map>
#include <limits>
#include <sstream>
#include <stdexcept>
#include <unordered_set>

using json = nlohmann::json;

namespace lokinet::webserver
{
  namespace
  {
    constexpr std::string_view kEmbeddedIndexHtml = R"HTML(
<!doctype html>
<html>
  <head><meta charset="UTF-8"><title>Lokinet Webserver</title></head>
  <body>
    <h2>lokinet-webserver is running</h2>
    <p>No external or embedded web GUI assets were found.</p>
  </body>
</html>
)HTML";

    constexpr size_t MAX_LOG_LINES = 2000;
    constexpr std::chrono::milliseconds RPC_TOTAL_TIMEOUT{1800};
    constexpr std::chrono::milliseconds RPC_CONNECT_TIMEOUT{1200};
    constexpr std::chrono::milliseconds RPC_REQUEST_TIMEOUT{2200};
    constexpr std::chrono::milliseconds STARTUP_GRACE_PERIOD{350};
    constexpr std::chrono::milliseconds STARTUP_GRACE_POLL{50};
    constexpr std::chrono::milliseconds CONFIG_GENERATE_TIMEOUT{3000};
    constexpr std::string_view kAuthRealm = "Lokinet Webserver";

    std::chrono::milliseconds
    positive_ms_env(std::string_view name, std::chrono::milliseconds fallback)
    {
      if (const char* raw = std::getenv(std::string{name}.c_str()))
      {
        try
        {
          const auto parsed = std::stoll(raw);
          if (parsed > 0)
            return std::chrono::milliseconds{parsed};
        }
        catch (...)
        {}
      }
      return fallback;
    }

    std::string
    now_timestamp()
    {
      using namespace std::chrono;
      const auto now = system_clock::now();
      const auto t = system_clock::to_time_t(now);
      char buf[64];
      std::strftime(buf, sizeof(buf), "%Y-%m-%d %H:%M:%S", std::localtime(&t));
      return buf;
    }

    std::string
    trim_copy(std::string in)
    {
      while (not in.empty() and std::isspace(static_cast<unsigned char>(in.front())))
        in.erase(in.begin());
      while (not in.empty() and std::isspace(static_cast<unsigned char>(in.back())))
        in.pop_back();
      return in;
    }

    bool
    iequals(std::string_view a, std::string_view b)
    {
      return a.size() == b.size()
          && std::equal(a.begin(), a.end(), b.begin(), [](unsigned char lhs, unsigned char rhs) {
               return std::tolower(lhs) == std::tolower(rhs);
             });
    }

    std::optional<std::string>
    read_text_file(const fs::path& path)
    {
      std::ifstream in{path};
      if (not in.is_open())
        return std::nullopt;

      std::stringstream ss;
      ss << in.rdbuf();
      return ss.str();
    }

    std::string
    join_notes(const std::vector<std::string>& notes)
    {
      std::string joined;
      for (size_t i = 0; i < notes.size(); ++i)
      {
        if (i)
          joined += " | ";
        joined += notes[i];
      }
      return joined;
    }

    fs::path
    dispatch_subscription_store_path(const fs::path& ini_path)
    {
      if (const auto parent = ini_path.parent_path(); not parent.empty())
        return parent / "dispatch_subscription.json";
      return fs::path{"dispatch_subscription.json"};
    }

    fs::path
    managed_exit_state_store_path(const fs::path& ini_path)
    {
      if (const auto parent = ini_path.parent_path(); not parent.empty())
        return parent / "dispatch_managed_exit.json";
      return fs::path{"dispatch_managed_exit.json"};
    }

    fs::path
    managed_exit_runtime_state_path(const fs::path& ini_path)
    {
      if (const auto parent = ini_path.parent_path(); not parent.empty())
        return parent / "dispatch_managed_exit_runtime.json";
      return fs::path{"dispatch_managed_exit_runtime.json"};
    }

    std::string
    dispatch_internal_shared_secret_env()
    {
      if (const char* raw = std::getenv("DISPATCH_INTERNAL_SHARED_SECRET"))
        return raw;
      return {};
    }

    json
    sanitize_dispatch_subscription_quota(const json& quota)
    {
      if (not quota.is_object())
        return json(nullptr);

      json sanitized = json::object();
      for (const auto* key : {"total_bytes", "used_bytes", "remaining_bytes"})
      {
        if (quota.contains(key) && quota[key].is_number_integer())
          sanitized[key] = quota[key];
        else if (quota.contains(key) && quota[key].is_number_unsigned())
          sanitized[key] = quota[key];
        else
          sanitized[key] = nullptr;
      }
      return sanitized;
    }

    void
    clear_dispatch_subscription_feed_metadata(json& state)
    {
      state["subscription_id"] = nullptr;
      state["wallet_address"] = nullptr;
      state["generated_at"] = nullptr;
      state["expires_at"] = nullptr;
      state["quota"] = nullptr;
    }

    void
    assign_dispatch_subscription_feed_metadata(json& state, const json& feed)
    {
      for (const auto* key : {"subscription_id", "wallet_address", "generated_at", "expires_at"})
      {
        if (feed.contains(key) && feed[key].is_string())
          state[key] = feed[key];
        else
          state[key] = nullptr;
      }

      if (feed.contains("quota"))
        state["quota"] = sanitize_dispatch_subscription_quota(feed["quota"]);
      else
        state["quota"] = nullptr;
    }

    json
    default_dispatch_subscription_state(const fs::path& path)
    {
      json state = {{"path", path.string()},
                    {"configured", false},
                    {"subscription_url", ""},
                    {"feed_status", nullptr},
                    {"last_sync_at", nullptr},
                    {"last_feed_version", nullptr},
                    {"last_error", nullptr},
                    {"managed_items", json::array()},
                    {"candidate_items", json::array()},
                    {"selection_preferences", json::object()}};
      clear_dispatch_subscription_feed_metadata(state);
      return state;
    }

    json
    read_dispatch_subscription_state(const IniStore& store)
    {
      auto state = default_dispatch_subscription_state(store.path());
      const auto raw = store.read();
      if (not raw.value("exists", false))
        return state;

      try
      {
        const auto parsed = json::parse(raw.value("content", ""));
        if (parsed.is_object())
        {
          for (auto itr = parsed.begin(); itr != parsed.end(); ++itr)
            state[itr.key()] = itr.value();
        }
      }
      catch (const std::exception& ex)
      {
        state["last_error"] = fmt::format("failed to parse saved subscription state: {}", ex.what());
      }

      const auto subscription_url = state.value("subscription_url", std::string{});
      state["configured"] = not subscription_url.empty();
      state["path"] = store.path().string();
      if (not state.contains("managed_items") || not state["managed_items"].is_array())
        state["managed_items"] = json::array();
      if (not state.contains("candidate_items") || not state["candidate_items"].is_array())
        state["candidate_items"] = state["managed_items"];
      if (not state.contains("apply_status") || not state["apply_status"].is_string())
        state["apply_status"] = state["managed_items"].empty() ? "pending" : "applied";
      if (not state.contains("last_apply_error") || (not state["last_apply_error"].is_null()
                                                     && not state["last_apply_error"].is_string()))
        state["last_apply_error"] = nullptr;
      if (not state.contains("selection_preferences") || not state["selection_preferences"].is_object())
        state["selection_preferences"] = json::object();
      for (const auto* key : {"subscription_id", "wallet_address", "generated_at", "expires_at"})
      {
        if (not state.contains(key) || state[key].is_null())
          state[key] = nullptr;
        else if (not state[key].is_string())
          state[key] = nullptr;
      }
      if (not state.contains("quota"))
        state["quota"] = nullptr;
      else
        state["quota"] = sanitize_dispatch_subscription_quota(state["quota"]);
      return state;
    }

    bool
    write_dispatch_subscription_state(IniStore& store, const json& state)
    {
      return store.write(state.dump(2));
    }

    json
    dispatch_subscription_item_public_view(const json& item)
    {
      if (not item.is_object())
        return json(nullptr);

      return json{{"exit", item.value("exit", std::string{})},
                  {"range", item.value("range", std::string{})},
                  {"token_id", item.value("token_id", std::string{})},
                  {"name", item.value("name", std::string{})},
                  {"region", item.value("region", std::string{})},
                  {"priority", item.value("priority", std::numeric_limits<int>::max())}};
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
    rpc_succeeded(const std::optional<json>& reply, std::string* error)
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
    normalize_dispatch_apply_error(std::string error)
    {
      if (error == "we could not find an exit with that name" || error == "could not find exit")
      {
        return "The subscription feed references exit names that Lokinet cannot resolve. These are placeholder "
               "ExitNode records; register real exit nodes in dispatch_control/admin before importing this "
               "subscription.";
      }
      return error;
    }

    std::optional<json>
    previous_subscription_item_with_token(const json& previous_state, const json& managed_item)
    {
      if (!managed_item.is_object())
        return std::nullopt;

      auto restored = managed_item;
      const auto current_token = trim_copy(restored.value("token", std::string{}));
      if (!current_token.empty())
        return restored;

      const auto range = managed_item.value("range", std::string{});
      const auto exit = managed_item.value("exit", std::string{});
      if (range.empty() || exit.empty())
        return restored;

      const auto candidates =
          previous_state.contains("candidate_items") && previous_state["candidate_items"].is_array()
          ? previous_state["candidate_items"]
          : json::array();
      for (const auto& candidate : candidates)
      {
        if (!candidate.is_object())
          continue;
        if (candidate.value("range", std::string{}) != range || candidate.value("exit", std::string{}) != exit)
          continue;

        const auto token = trim_copy(candidate.value("token", std::string{}));
        if (!token.empty())
        {
          restored["token"] = token;
          break;
        }
      }

      return restored;
    }

    json
    dispatch_subscription_items_public_view(const json& items)
    {
      json public_items = json::array();
      if (not items.is_array())
        return public_items;

      for (const auto& item : items)
      {
        if (not item.is_object())
          continue;
        public_items.push_back(dispatch_subscription_item_public_view(item));
      }
      return public_items;
    }

    json
    dispatch_subscription_status_view(const json& state)
    {
      return json{
          {"configured", state.value("configured", false)},
          {"subscription_url", state.value("subscription_url", std::string{})},
          {"subscription_id",
           state.contains("subscription_id") ? state["subscription_id"] : json(nullptr)},
          {"wallet_address", state.contains("wallet_address") ? state["wallet_address"] : json(nullptr)},
          {"feed_status", state.contains("feed_status") ? state["feed_status"] : json(nullptr)},
          {"generated_at", state.contains("generated_at") ? state["generated_at"] : json(nullptr)},
          {"expires_at", state.contains("expires_at") ? state["expires_at"] : json(nullptr)},
          {"quota",
           state.contains("quota") ? sanitize_dispatch_subscription_quota(state["quota"]) : json(nullptr)},
          {"last_sync_at", state.contains("last_sync_at") ? state["last_sync_at"] : json(nullptr)},
          {"last_feed_version",
           state.contains("last_feed_version") ? state["last_feed_version"] : json(nullptr)},
          {"last_error", state.contains("last_error") ? state["last_error"] : json(nullptr)},
          {"apply_status", state.contains("apply_status") ? state["apply_status"] : json("pending")},
          {"last_apply_error",
           state.contains("last_apply_error") ? state["last_apply_error"] : json(nullptr)},
          {"managed_items",
           dispatch_subscription_items_public_view(
               state.contains("managed_items") ? state["managed_items"] : json::array())},
          {"candidate_items",
           dispatch_subscription_items_public_view(
               state.contains("candidate_items") ? state["candidate_items"] : json::array())},
          {"selection_preferences",
           state.contains("selection_preferences") ? state["selection_preferences"] : json::object()}};
    }

    json
    dispatch_subscription_full_view(const json& state)
    {
      auto full = dispatch_subscription_status_view(state);
      full["path"] = state.value("path", std::string{});
      return full;
    }

    json
    default_managed_exit_state(const fs::path& path)
    {
      return json{{"path", path.string()},
                  {"registered", false},
                  {"dispatch_control_url", ""},
                  {"traffic_server_url", ""},
                  {"node_id", ""},
                  {"name", ""},
                  {"region", ""},
                  {"exit", ""},
                  {"range", "0.0.0.0/0"},
                  {"priority", 100},
                  {"node_pool_id", nullptr},
                  {"last_registration_at", nullptr},
                  {"last_registration_error", nullptr}};
    }

    json
    sanitize_managed_exit_state(json state, const fs::path& path)
    {
      auto sanitized = default_managed_exit_state(path);
      if (state.is_object())
      {
        for (auto itr = state.begin(); itr != state.end(); ++itr)
          sanitized[itr.key()] = itr.value();
      }

      sanitized["path"] = path.string();
      sanitized["registered"] = sanitized.value("registered", false);

      if ((!sanitized.contains("dispatch_control_url")
           || !sanitized["dispatch_control_url"].is_string()
           || trim_copy(sanitized["dispatch_control_url"].get<std::string>()).empty())
          && sanitized.contains("dispatch_api_url") && sanitized["dispatch_api_url"].is_string())
      {
        sanitized["dispatch_control_url"] = trim_copy(sanitized["dispatch_api_url"].get<std::string>());
      }
      sanitized.erase("dispatch_api_url");

      for (const auto* key :
           {"dispatch_control_url", "traffic_server_url", "node_id", "name", "region", "exit", "range"})
      {
        if (!sanitized.contains(key) || !sanitized[key].is_string())
          sanitized[key] = default_managed_exit_state(path)[key];
      }

      if (!sanitized.contains("priority") || !sanitized["priority"].is_number_integer())
        sanitized["priority"] = 100;
      if (!sanitized.contains("node_pool_id") || (!sanitized["node_pool_id"].is_null()
                                                  && !sanitized["node_pool_id"].is_string()))
        sanitized["node_pool_id"] = nullptr;

      for (const auto* key : {"last_registration_at", "last_registration_error"})
      {
        if (!sanitized.contains(key) || (not sanitized[key].is_null() && !sanitized[key].is_string()))
          sanitized[key] = nullptr;
      }

      return sanitized;
    }

    json
    read_managed_exit_state(const IniStore& store)
    {
      const auto raw = store.read();
      if (!raw.value("exists", false))
        return default_managed_exit_state(store.path());

      try
      {
        return sanitize_managed_exit_state(json::parse(raw.value("content", "")), store.path());
      }
      catch (const std::exception& ex)
      {
        auto state = default_managed_exit_state(store.path());
        state["last_registration_error"] =
            fmt::format("failed to parse saved managed exit state: {}", ex.what());
        return state;
      }
    }

    bool
    write_managed_exit_state(IniStore& store, const json& state)
    {
      return store.write(sanitize_managed_exit_state(state, store.path()).dump(2));
    }

    ManagedExitConfig
    managed_exit_config_from_state(const json& state)
    {
      ManagedExitConfig config;
      config.registered = state.value("registered", false);
      config.dispatch_control_url = trim_copy(
          state.value(
              "dispatch_control_url",
              state.value("dispatch_api_url", std::string{})));
      config.traffic_server_url = trim_copy(state.value("traffic_server_url", std::string{}));
      config.node_id = trim_copy(state.value("node_id", std::string{}));
      config.name = trim_copy(state.value("name", std::string{}));
      config.region = trim_copy(state.value("region", std::string{}));
      config.exit = trim_copy(state.value("exit", std::string{}));
      config.range = trim_copy(state.value("range", std::string{"0.0.0.0/0"}));
      config.priority = state.value("priority", 100);
      if (state.contains("node_pool_id") && state["node_pool_id"].is_string())
      {
        const auto pool = trim_copy(state["node_pool_id"].get<std::string>());
        if (!pool.empty())
          config.node_pool_id = pool;
      }
      return config;
    }

    json
    managed_exit_state_view(const json& state, const ManagedExitRuntimeSnapshot& runtime)
    {
      auto view = sanitize_managed_exit_state(state, fs::path{state.value("path", std::string{})});
      view["dispatch_api_url"] = view.value("dispatch_control_url", std::string{});
      view["runtime"] = runtime;
      view["configured"] = !trim_copy(view.value("dispatch_control_url", std::string{})).empty()
          && !trim_copy(view.value("traffic_server_url", std::string{})).empty()
          && !trim_copy(view.value("node_id", std::string{})).empty()
          && !trim_copy(view.value("name", std::string{})).empty()
          && !trim_copy(view.value("region", std::string{})).empty()
          && !trim_copy(view.value("exit", std::string{})).empty()
          && !trim_copy(view.value("range", std::string{})).empty();
      return view;
    }

    std::optional<json>
    fetch_subscription_feed_json(const std::string& subscription_url, std::string* error)
    {
      const auto response = cpr::Get(
          cpr::Url{subscription_url},
          cpr::Header{{"Accept", "application/json"}},
          cpr::Timeout{3000});

      if (response.error.code != cpr::ErrorCode::OK)
      {
        if (error)
          *error = fmt::format("feed request failed: {}", response.error.message);
        return std::nullopt;
      }

      if (response.status_code < 200 || response.status_code >= 300)
      {
        if (error)
          *error = fmt::format("feed request returned HTTP {}", response.status_code);
        return std::nullopt;
      }

      try
      {
        return json::parse(response.text);
      }
      catch (const std::exception& ex)
      {
        if (error)
          *error = fmt::format("feed response is not valid JSON: {}", ex.what());
        return std::nullopt;
      }
    }

    int64_t
    feed_version_value(const json& feed)
    {
      if (!feed.contains("version"))
        return 0;
      if (feed["version"].is_number_integer())
        return feed["version"].get<int64_t>();
      if (feed["version"].is_number_unsigned())
        return static_cast<int64_t>(feed["version"].get<uint64_t>());
      return 0;
    }

    bool
    collect_subscription_feed_items(
        const json& feed,
        std::vector<json>* validated_items_out,
        std::string* error)
    {
      if (validated_items_out)
        validated_items_out->clear();

      if (not feed.contains("items") || not feed["items"].is_array())
      {
        if (error)
          *error = "feed.items must be an array";
        return false;
      }

      try
      {
        for (const auto& item : feed["items"])
        {
          if (not item.is_object() || not item.contains("exit") || not item.contains("token")
              || not item.contains("range"))
          {
            if (error)
              *error = "feed item missing exit, token, or range";
            return false;
          }

          const auto exit = trim_copy(item.at("exit").get<std::string>());
          const auto token = trim_copy(item.at("token").get<std::string>());
          const auto range = trim_copy(item.at("range").get<std::string>());
          const auto priority = item.value("priority", std::numeric_limits<int>::max());

          if (exit.empty() || token.empty() || range.empty())
          {
            if (error)
              *error = "feed item exit, token, and range must be non-empty strings";
            return false;
          }

          auto candidate = json{{"exit", exit},
                                {"token", token},
                                {"range", range},
                                {"token_id", item.value("token_id", "")},
                                {"name", item.value("name", "")},
                                {"region", item.value("region", "")},
                                {"priority", priority}};
          if (validated_items_out)
            validated_items_out->push_back(std::move(candidate));
        }

        if (validated_items_out)
          std::sort(
              validated_items_out->begin(),
              validated_items_out->end(),
              [](const json& lhs, const json& rhs) {
                const auto left_range = lhs.value("range", std::string{});
                const auto right_range = rhs.value("range", std::string{});
                if (left_range != right_range)
                  return left_range < right_range;
                const auto left_priority = lhs.value("priority", std::numeric_limits<int>::max());
                const auto right_priority = rhs.value("priority", std::numeric_limits<int>::max());
                if (left_priority != right_priority)
                  return left_priority < right_priority;
                return lhs.value("exit", std::string{}) < rhs.value("exit", std::string{});
              });
        return true;
      }
      catch (const std::exception& ex)
      {
        if (error)
          *error = fmt::format("invalid feed item payload: {}", ex.what());
        return false;
      }
    }

    std::optional<json>
    add_exit_mapping(
        const std::function<std::optional<json>(std::string_view, std::optional<json>)>& rpc_json,
        std::string_view exit,
        std::string_view token,
        std::optional<std::string_view> range,
        std::string* error)
    {
      json payload{{"exit", std::string{exit}}};
      if (!token.empty())
        payload["token"] = std::string{token};
      if (range)
        payload["range"] = std::string{*range};

      const auto result = rpc_json("llarp.exit", payload);
      if (!rpc_succeeded(result, error))
      {
        if (error)
        {
          if (error->empty())
            *error = fmt::format("failed to import exit {}", exit);
          *error = normalize_dispatch_apply_error(*error);
        }
      }
      return result;
    }

    std::optional<json>
    remove_exit_mapping(
        const std::function<std::optional<json>(std::string_view, std::optional<json>)>& rpc_json,
        std::optional<std::string_view> range,
        std::string* error)
    {
      json payload{{"unmap", true}};
      if (range)
        payload["range"] = std::string{*range};

      const auto result = rpc_json("llarp.exit", payload);
      if (!rpc_succeeded(result, error) && error && error->empty())
      {
        if (range)
          *error = fmt::format("failed to remove managed range {}", *range);
        else
          *error = "failed to remove exit mapping";
      }
      return result;
    }

    bool
    apply_subscription_candidates(
        const std::function<std::optional<json>(std::string_view, std::optional<json>)>& rpc_json,
        const json& previous_state,
        const std::vector<json>& candidate_items,
        std::string* error,
        json* managed_items_out,
        json* selection_preferences_out)
    {
      if (managed_items_out)
        *managed_items_out = json::array();
      if (selection_preferences_out)
        *selection_preferences_out = json::object();

      const auto previous_items = previous_state.contains("managed_items") && previous_state["managed_items"].is_array()
          ? previous_state["managed_items"]
          : json::array();
      const auto previous_preferences =
          previous_state.contains("selection_preferences") && previous_state["selection_preferences"].is_object()
          ? previous_state["selection_preferences"]
          : json::object();

      std::map<std::string, json> previous_items_by_range;
      for (const auto& item : previous_items)
      {
        if (not item.is_object())
          continue;
        const auto range = item.value("range", std::string{});
        if (range.empty())
          continue;
        if (const auto restored = previous_subscription_item_with_token(previous_state, item))
          previous_items_by_range[range] = *restored;
      }

      json managed_items = json::array();
      json selection_preferences = json::object();
      std::map<std::string, std::vector<json>> items_by_range;
      for (const auto& item : candidate_items)
      {
        if (not item.is_object())
          continue;
        const auto range = item.value("range", std::string{});
        if (range.empty())
          continue;
        items_by_range[range].push_back(item);
      }

      for (auto& [range, range_items] : items_by_range)
      {
        if (range_items.empty())
          continue;

        std::sort(
            range_items.begin(),
            range_items.end(),
            [](const json& lhs, const json& rhs) {
              const auto left_priority = lhs.value("priority", std::numeric_limits<int>::max());
              const auto right_priority = rhs.value("priority", std::numeric_limits<int>::max());
              if (left_priority != right_priority)
                return left_priority < right_priority;
              return lhs.value("exit", std::string{}) < rhs.value("exit", std::string{});
            });

        std::string mode = "auto";
        std::string preferred_exit;
        if (previous_preferences.contains(range) && previous_preferences[range].is_object())
        {
          const auto& previous_pref = previous_preferences[range];
          const auto requested_mode = trim_copy(previous_pref.value("mode", std::string{"auto"}));
          if (requested_mode == "manual")
            mode = "manual";
          preferred_exit = trim_copy(previous_pref.value("preferred_exit", std::string{}));
        }

        auto selected_itr = range_items.begin();
        if (mode == "manual" && not preferred_exit.empty())
        {
          const auto preferred = std::find_if(
              range_items.begin(),
              range_items.end(),
              [&preferred_exit](const json& item) {
                return item.value("exit", std::string{}) == preferred_exit;
              });
          if (preferred != range_items.end())
            selected_itr = preferred;
          else
          {
            mode = "auto";
            preferred_exit.clear();
          }
        }
        else
        {
          mode = "auto";
          preferred_exit.clear();
        }

        const auto& item = *selected_itr;
        const auto exit = item["exit"].get<std::string>();
        const auto token = item["token"].get<std::string>();
        managed_items.push_back(
            json{{"exit", item["exit"]},
                 {"token", item["token"]},
                 {"range", item["range"]},
                 {"token_id", item.value("token_id", "")},
                 {"name", item.value("name", "")},
                 {"region", item.value("region", "")},
                 {"priority", item.value("priority", std::numeric_limits<int>::max())}});
        selection_preferences[range] = json{{"mode", mode}, {"preferred_exit", preferred_exit}};
      }

      const auto restore_previous_range =
          [&](std::string_view range) {
            const auto previous = previous_items_by_range.find(std::string{range});
            if (previous == previous_items_by_range.end())
            {
              (void)remove_exit_mapping(
                  rpc_json,
                  std::optional<std::string_view>{range},
                  nullptr);
              return;
            }

            const auto restored_exit = trim_copy(previous->second.value("exit", std::string{}));
            const auto restored_token = trim_copy(previous->second.value("token", std::string{}));
            if (restored_exit.empty())
            {
              (void)remove_exit_mapping(
                  rpc_json,
                  std::optional<std::string_view>{range},
                  nullptr);
              return;
            }

            (void)add_exit_mapping(
                rpc_json,
                restored_exit,
                restored_token,
                std::optional<std::string_view>{range},
                nullptr);
          };

      std::vector<std::string> applied_ranges;
      applied_ranges.reserve(managed_items.size());
      for (const auto& item : managed_items)
      {
        const auto range = item.value("range", std::string{});
        const auto exit = item.value("exit", std::string{});
        const auto token = item.value("token", std::string{});
        if (range.empty() || exit.empty())
          continue;

        const auto result = add_exit_mapping(
            rpc_json,
            exit,
            token,
            std::optional<std::string_view>{range},
            error);
        if (!rpc_succeeded(result, error))
        {
          for (auto itr = applied_ranges.rbegin(); itr != applied_ranges.rend(); ++itr)
            restore_previous_range(*itr);
          return false;
        }

        applied_ranges.push_back(range);
      }

      std::vector<std::string> removed_ranges;
      for (const auto& [range, previous_item] : previous_items_by_range)
      {
        if (selection_preferences.contains(range))
          continue;

      const auto result = remove_exit_mapping(
            rpc_json,
            std::optional<std::string_view>{range},
            error);
        if (!rpc_succeeded(result, error))
        {
          if (error)
            *error = normalize_dispatch_apply_error(*error);
          for (auto itr = removed_ranges.rbegin(); itr != removed_ranges.rend(); ++itr)
            restore_previous_range(*itr);
          for (auto itr = applied_ranges.rbegin(); itr != applied_ranges.rend(); ++itr)
            restore_previous_range(*itr);
          return false;
        }

        removed_ranges.push_back(range);
      }

      if (managed_items_out)
        *managed_items_out = std::move(managed_items);
      if (selection_preferences_out)
        *selection_preferences_out = std::move(selection_preferences);

      return true;
    }

    bool
    ensure_config_exists(
        const fs::path& lokinet_bin,
        const fs::path& config_path,
        bool* generated,
        std::string* error)
    {
      if (generated)
        *generated = false;

      try
      {
        if (fs::exists(config_path))
        {
          if (!fs::is_regular_file(config_path))
          {
            if (error)
              *error = fmt::format("config path {} exists but is not a file", config_path.string());
            return false;
          }
          return true;
        }
      }
      catch (const std::exception& ex)
      {
        if (error)
          *error = fmt::format("failed to inspect config path {}: {}", config_path.string(), ex.what());
        return false;
      }

      try
      {
        if (const auto parent = config_path.parent_path(); !parent.empty())
          fs::create_directories(parent);
      }
      catch (const std::exception& ex)
      {
        if (error)
          *error = fmt::format(
              "failed to prepare config directory for {}: {}", config_path.string(), ex.what());
        return false;
      }

      auto child = ProcessSupervisor::spawn(
          {lokinet_bin.string(), "--generate", "--config", config_path.string()},
          false,
          false);
      if (not child)
      {
        if (error)
          *error = fmt::format(
              "failed to generate default config at {} using {}", config_path.string(), lokinet_bin.string());
        return false;
      }

      const auto exit_code = child->wait(CONFIG_GENERATE_TIMEOUT);
      if (not exit_code)
      {
        if (error)
          *error = fmt::format("timed out generating default config at {}", config_path.string());
        return false;
      }
      if (*exit_code != 0)
      {
        if (error)
          *error = fmt::format(
              "lokinet --generate failed for {} with exit code {}", config_path.string(), *exit_code);
        return false;
      }

      try
      {
        if (not fs::exists(config_path))
        {
          if (error)
            *error = fmt::format("default config was not created at {}", config_path.string());
          return false;
        }
      }
      catch (const std::exception& ex)
      {
        if (error)
          *error = fmt::format("failed to verify generated config {}: {}", config_path.string(), ex.what());
        return false;
      }

      if (generated)
        *generated = true;
      return true;
    }

    bool
    validate_config_for_role(const fs::path& config_path, std::string_view content, std::string* error)
    {
      try
      {
        llarp::Config conf{
            config_path.parent_path().empty() ? fs::current_path() : config_path.parent_path()};
        if (not conf.LoadString(content, false))
        {
          if (error)
            *error = fmt::format("lokinet rejected config at {}", config_path.string());
          return false;
        }
      }
      catch (const std::exception& ex)
      {
        if (error)
          *error = fmt::format("invalid lokinet config at {}: {}", config_path.string(), ex.what());
        return false;
      }

      const auto mode = inspect_node_mode(content);
      std::vector<std::string> notes;
      if (mode.mode == NodeMode::exit_node)
      {
        if (trim_copy(mode.keyfile).empty())
          notes.emplace_back("missing [network] keyfile for ExitNode identity");
        if (trim_copy(mode.ifaddr).empty())
          notes.emplace_back("missing [network] ifaddr for ExitNode traffic");
        if (not mode.has_reachable)
          notes.emplace_back("missing [network] reachable=true for ExitNode discoverability");
        else if (not mode.reachable)
          notes.emplace_back("[network] reachable must be true in ExitNode mode");
      }

      if (notes.empty())
        return true;

      if (error)
        *error = "Config preflight failed: " + join_notes(notes);
      return false;
    }

    bool
    ensure_config_preflight_ready(
        const fs::path& lokinet_bin,
        const fs::path& config_path,
        bool* generated,
        std::string* error)
    {
      if (not ensure_config_exists(lokinet_bin, config_path, generated, error))
        return false;

      auto content = read_text_file(config_path);
      if (not content)
      {
        if (error)
          *error = fmt::format("failed to read config at {}", config_path.string());
        return false;
      }

      return validate_config_for_role(config_path, *content, error);
    }

    bool
    ensure_exit_runtime_ready(
        const fs::path& config_path,
        std::optional<std::string> outbound_interface,
        ExitSystemStatus* system_status,
        std::string* error)
    {
      auto content = read_text_file(config_path);
      if (not content)
      {
        if (error)
          *error = fmt::format("failed to read config at {}", config_path.string());
        return false;
      }

      auto system = inspect_exit_system(*content);
      if (system.mode != NodeMode::exit_node)
      {
        if (system_status)
          *system_status = std::move(system);
        return true;
      }

      system = apply_exit_system(*content, std::move(outbound_interface));
      if (system_status)
        *system_status = system;

      if (system.applied)
        return true;

      if (error)
      {
        if (not system.notes.empty())
          *error = "ExitNode system setup incomplete: " + join_notes(system.notes);
        else
          *error = "ExitNode system setup incomplete.";
      }
      return false;
    }

    bool
    ensure_startup_ready(
        const fs::path& lokinet_bin,
        const fs::path& config_path,
        std::optional<std::string> outbound_interface,
        bool* config_generated,
        ExitSystemStatus* system_status,
        std::string* error)
    {
      if (!ensure_config_preflight_ready(lokinet_bin, config_path, config_generated, error))
        return false;

      return ensure_exit_runtime_ready(config_path, std::move(outbound_interface), system_status, error);
    }

    std::optional<std::string_view>
    find_header_value(const HttpRequest& req, std::string_view name)
    {
      for (const auto& [key, value] : req.headers)
      {
        if (iequals(key, name))
          return value;
      }
      return std::nullopt;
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

    bool
    secure_hex_equal(std::string_view left, std::string_view right)
    {
      if (left.size() != right.size() || left.empty() || left.size() % 2 != 0)
        return false;
      return CRYPTO_memcmp(left.data(), right.data(), left.size()) == 0;
    }

    std::string
    normalize_base_url(std::string value)
    {
      while (!value.empty() && value.back() == '/')
        value.pop_back();
      return value;
    }

    std::optional<json>
    signed_json_request(
        std::string_view base_url,
        std::string_view method,
        std::string_view path,
        std::optional<json> payload,
        std::string_view shared_secret,
        std::string* error)
    {
      const auto body = payload ? payload->dump() : std::string{};
      auto headers = cpr::Header{
          {"Accept", "application/json"},
          {"Content-Type", "application/json"},
      };

      if (!shared_secret.empty())
      {
        const auto timestamp = std::to_string(
            std::chrono::duration_cast<std::chrono::milliseconds>(
                std::chrono::system_clock::now().time_since_epoch())
                .count());
        const auto body_sha256 = sha256_hex(body);
        headers["x-dispatch-timestamp"] = timestamp;
        headers["x-dispatch-content-sha256"] = body_sha256;
        headers["x-dispatch-signature"] =
            hmac_sha256_hex(shared_secret, signature_payload(method, path, timestamp, body_sha256));
      }

      const auto url = fmt::format("{}{}", normalize_base_url(std::string{base_url}), path);
      cpr::Response response;
      if (method == "GET")
        response = cpr::Get(cpr::Url{url}, headers, cpr::Timeout{3000});
      else if (method == "POST")
        response = cpr::Post(cpr::Url{url}, headers, cpr::Body{body}, cpr::Timeout{3000});
      else if (method == "PUT")
        response = cpr::Put(cpr::Url{url}, headers, cpr::Body{body}, cpr::Timeout{3000});
      else
      {
        if (error)
          *error = fmt::format("unsupported HTTP method {}", method);
        return std::nullopt;
      }

      if (response.error.code != cpr::ErrorCode::OK)
      {
        if (error)
          *error = response.error.message;
        return std::nullopt;
      }

      json parsed = json::object();
      if (!response.text.empty())
      {
        try
        {
          parsed = json::parse(response.text);
        }
        catch (const std::exception& ex)
        {
          if (error)
            *error = fmt::format("invalid JSON response: {}", ex.what());
          return std::nullopt;
        }
      }

      if (response.status_code < 200 || response.status_code >= 300)
      {
        if (error)
          *error = parsed.contains("error") && parsed["error"].is_string()
              ? parsed["error"].get<std::string>()
              : fmt::format("HTTP {}", response.status_code);
        return std::nullopt;
      }

      return parsed;
    }

    std::string
    strip_ansi_escapes(std::string_view in)
    {
      std::string out;
      out.reserve(in.size());

      for (size_t i = 0; i < in.size(); ++i)
      {
        const unsigned char ch = static_cast<unsigned char>(in[i]);
        if (ch == '\r')
          continue;

        if (ch == '\x1b')
        {
          if (i + 1 >= in.size())
            break;

          const char next = in[++i];
          if (next == '[')
          {
            // Consume CSI sequences such as ESC[32m
            while (i + 1 < in.size())
            {
              const unsigned char seq = static_cast<unsigned char>(in[++i]);
              if (seq >= '@' && seq <= '~')
                break;
            }
          }
          else if (next == ']')
          {
            // Consume OSC sequences terminated by BEL or the ST sequence.
            while (i + 1 < in.size())
            {
              const char seq = in[++i];
              if (seq == '\a')
                break;
              if (seq == '\x1b' && i + 1 < in.size() && in[i + 1] == '\\')
              {
                ++i;
                break;
              }
            }
          }
          continue;
        }

        out.push_back(static_cast<char>(ch));
      }

      return out;
    }

    std::optional<fs::path>
    normalize_static_relative_path(const std::string& path)
    {
      fs::path rel = path == "/" ? fs::path{"index.html"} : fs::path{path}.lexically_relative("/");
      rel = rel.lexically_normal();
      if (rel.empty() || rel == ".")
        rel = fs::path{"index.html"};

      for (const auto& part : rel)
      {
        if (part == "..")
          return std::nullopt;
      }

      return rel;
    }

    bool
    starts_with_timestamp(std::string_view line)
    {
      if (line.size() < 21)
        return false;

      const auto digit = [&line](size_t pos) {
        return std::isdigit(static_cast<unsigned char>(line[pos])) != 0;
      };

      return line[0] == '[' && digit(1) && digit(2) && digit(3) && digit(4) && line[5] == '-'
          && digit(6) && digit(7) && line[8] == '-' && digit(9) && digit(10) && line[11] == ' '
          && digit(12) && digit(13) && line[14] == ':' && digit(15) && digit(16)
          && line[17] == ':' && digit(18) && digit(19) && line[20] == ']';
    }

    struct SchemaOption
    {
      std::string key;
      std::string default_value;
      std::vector<std::string> comments;
      bool multi = false;
    };

    std::optional<json>
    parse_generated_ini_schema(const fs::path& p)
    {
      std::ifstream in{p};
      if (not in.is_open())
        return std::nullopt;

      std::string current_section;
      std::vector<std::string> pending_comments;
      std::map<std::string, std::vector<SchemaOption>> sections;
      std::unordered_map<std::string, std::unordered_set<std::string>> seen_keys;

      std::string line;
      while (std::getline(in, line))
      {
        auto trimmed = trim_copy(line);
        if (trimmed.empty())
        {
          pending_comments.clear();
          continue;
        }

        if (trimmed.starts_with('[') && trimmed.ends_with(']'))
        {
          current_section = trim_copy(trimmed.substr(1, trimmed.size() - 2));
          pending_comments.clear();
          continue;
        }

        if (trimmed.starts_with('#'))
        {
          auto body = trim_copy(trimmed.substr(1));
          const auto eq = body.find('=');
          if (eq != std::string::npos and not current_section.empty())
          {
            auto key = trim_copy(body.substr(0, eq));
            auto def = body.substr(eq + 1);
            if (not key.empty() and not seen_keys[current_section].count(key))
            {
              std::string joined;
              for (size_t i = 0; i < pending_comments.size(); ++i)
              {
                if (i)
                  joined += " ";
                joined += pending_comments[i];
              }
              auto lower = joined;
              std::transform(
                  lower.begin(),
                  lower.end(),
                  lower.begin(),
                  [](unsigned char c) { return std::tolower(c); });
              const bool multi =
                  lower.find("multiple times") != std::string::npos
                  || lower.find("multiple values accepted") != std::string::npos
                  || lower.find("can be specified multiple times") != std::string::npos
                  || lower.find("provided multiple times") != std::string::npos;

              sections[current_section].push_back(
                  SchemaOption{std::move(key), std::move(def), pending_comments, multi});
              seen_keys[current_section].insert(sections[current_section].back().key);
            }
            pending_comments.clear();
          }
          else
          {
            if (not body.empty())
              pending_comments.push_back(std::move(body));
          }
          continue;
        }

        pending_comments.clear();
      }

      json out_sections = json::array();
      for (auto& [section_name, opts] : sections)
      {
        json items = json::array();
        for (auto& opt : opts)
        {
          items.push_back(json{
              {"key", opt.key},
              {"default", opt.default_value},
              {"comments", opt.comments},
              {"multi", opt.multi},
          });
        }
        out_sections.push_back(json{{"name", section_name}, {"options", std::move(items)}});
      }

      return json{{"sections", std::move(out_sections)}};
    }

    void
    normalize_schema_defaults(json& schema)
    {
      if (not schema.is_object() || not schema.contains("sections") || not schema["sections"].is_array())
        return;

      for (auto& section : schema["sections"])
      {
        if (not section.is_object() || section.value("name", "") != "router")
          continue;
        if (not section.contains("options") || not section["options"].is_array())
          continue;

        for (auto& option : section["options"])
        {
          if (not option.is_object() || option.value("key", "") != "data-dir")
            continue;
          option["default"] = llarp::GetDefaultDataDir().string();
          return;
        }
      }
    }
  }  // namespace

  namespace
  {
    std::optional<std::string>
    omq_request_raw(
        std::string_view rpc_address,
        std::string_view method,
        std::optional<std::string> arg = std::nullopt)
    {
      auto promise = std::make_shared<std::promise<std::optional<std::string>>>();
      auto future = promise->get_future();

      const auto rpc = std::string{rpc_address};
      const auto meth = std::string{method};
      std::thread([promise, rpc, meth, arg = std::move(arg)]() mutable {
        try
        {
          auto result_promise = std::make_shared<std::promise<std::optional<std::string>>>();
          auto result_future = result_promise->get_future();

          oxenmq::OxenMQ omq{{}, oxenmq::LogLevel::warn};
          omq.start();

          auto connect_promise = std::make_shared<std::promise<bool>>();
          auto connect_future = connect_promise->get_future();
          auto connect_done = std::make_shared<std::atomic<bool>>(false);
          const auto conn_id = omq.connect_remote(
              oxenmq::address(rpc),
              [connect_promise, connect_done](auto) {
                if (!connect_done->exchange(true))
                  connect_promise->set_value(true);
              },
              [connect_promise, connect_done](auto, std::string_view) {
                if (!connect_done->exchange(true))
                  connect_promise->set_value(false);
              });

          if (connect_future.wait_for(RPC_CONNECT_TIMEOUT) != std::future_status::ready)
          {
            promise->set_value(std::nullopt);
            return;
          }
          if (not connect_future.get())
          {
            promise->set_value(std::nullopt);
            return;
          }

          auto result_done = std::make_shared<std::atomic<bool>>(false);
          auto cb = [result_promise, result_done](bool success, std::vector<std::string> data) {
            if (result_done->exchange(true))
              return;
            if ((not success) || data.empty())
            {
              result_promise->set_value(std::nullopt);
              return;
            }
            result_promise->set_value(data[0]);
          };

          if (arg)
            omq.request(conn_id, meth, std::move(cb), *arg);
          else
            omq.request(conn_id, meth, std::move(cb));

          if (result_future.wait_for(RPC_REQUEST_TIMEOUT) != std::future_status::ready)
          {
            promise->set_value(std::nullopt);
            return;
          }

          promise->set_value(result_future.get());
        }
        catch (...)
        {
          promise->set_value(std::nullopt);
        }
      }).detach();

      if (future.wait_for(RPC_TOTAL_TIMEOUT) != std::future_status::ready)
        return std::nullopt;
      return future.get();
    }
  }  // namespace

  std::optional<json>
  omq_request(std::string_view rpc_address, std::string_view method, std::optional<json> args)
  {
    auto maybe_str = omq_request_raw(
        rpc_address, method, args ? std::optional<std::string>{args->dump()} : std::nullopt);
    if (not maybe_str)
      return std::nullopt;
    try
    {
      return json::parse(*maybe_str);
    }
    catch (...)
    {
      return std::nullopt;
    }
  }

  struct WebserverApp::DispatchSubscriptionSyncResult
  {
    bool ok = false;
    bool applied = false;
    int http_status = 200;
    json state = json::object();
    json feed = json::object();
    std::string error_message;
  };

  void
  LogBuffer::push(std::string line)
  {
    std::lock_guard lock{m_mutex};
    line = strip_ansi_escapes(line);
    if (line.empty())
      return;

    if (starts_with_timestamp(line))
      m_lines.emplace_back(std::move(line));
    else
      m_lines.emplace_back(fmt::format("[{}] {}", now_timestamp(), std::move(line)));

    if (m_lines.size() > MAX_LOG_LINES)
      m_lines.pop_front();
  }

  std::vector<std::string>
  LogBuffer::snapshot() const
  {
    std::lock_guard lock{m_mutex};
    return {m_lines.begin(), m_lines.end()};
  }

  LokinetProcessManager::LokinetProcessManager(LogBuffer& logs) : m_logs{logs} {}

  LokinetProcessManager::~LokinetProcessManager()
  {
    std::string ignored;
    if (m_process.valid())
    {
      (void)m_process.terminate(false, &ignored);
      (void)m_process.wait(std::chrono::milliseconds(2000));
    }
    stop_reader();
    m_process.clear();
  }

  bool
  LokinetProcessManager::start(const fs::path& binary, const fs::path& config)
  {
    if (running())
      return true;

    stop_reader();
    m_process.clear();

    auto child = ProcessSupervisor::spawn(
        {binary.string(), "--config", config.string()},
        true,
        false);
    if (not child)
      return false;

    m_process = std::move(*child);
    start_reader();

    const auto deadline = std::chrono::steady_clock::now() + STARTUP_GRACE_PERIOD;
    while (std::chrono::steady_clock::now() < deadline)
    {
      if (!m_process.running())
      {
        stop_reader();
        m_process.clear();
        return false;
      }
      std::this_thread::sleep_for(STARTUP_GRACE_POLL);
    }

    return true;
  }

  bool
  LokinetProcessManager::stop(std::string* error)
  {
    if (!m_process.valid())
      return true;

    std::string ignored;
    if (!m_process.terminate(true, error ? error : &ignored))
      return false;

    (void)m_process.wait(std::chrono::milliseconds(2000));
    stop_reader();
    m_process.clear();
    return true;
  }

  bool
  LokinetProcessManager::running()
  {
    if (not m_process.valid())
      return false;

    if (m_process.running())
      return true;

    (void)m_process.wait(std::chrono::milliseconds(0));
    stop_reader();
    m_process.clear();
    return false;
  }

  void
  LokinetProcessManager::start_reader()
  {
    m_reader = std::thread([this]() {
      std::string line;
      char c;
      while (m_process.read_output_char(c))
      {
        if (c == '\n')
        {
          if (not line.empty())
            m_logs.push(line);
          line.clear();
        }
        else
          line.push_back(c);
      }

      if (not line.empty())
        m_logs.push(line);
    });
  }

  void
  LokinetProcessManager::stop_reader()
  {
    if (m_reader.joinable())
      m_reader.join();
    m_process.close_output();
  }

  IniStore::IniStore(fs::path path) : m_path{std::move(path)} {}

  json
  IniStore::read() const
  {
    if (not fs::exists(m_path))
      return json{{"exists", false}, {"content", ""}, {"path", m_path.string()}};

    std::ifstream in{m_path};
    std::stringstream ss;
    ss << in.rdbuf();
    return json{{"exists", true}, {"content", ss.str()}, {"path", m_path.string()}};
  }

  bool
  IniStore::write(const std::string& content)
  {
    try
    {
      if (const auto parent = m_path.parent_path(); !parent.empty())
        fs::create_directories(parent);
      if (fs::exists(m_path))
        fs::copy_file(m_path, m_path.string() + ".bak", fs::copy_options::overwrite_existing);
      std::ofstream out{m_path, std::ios::trunc};
      out << content;
      return true;
    }
    catch (...)
    {
      return false;
    }
  }

  const fs::path&
  IniStore::path() const
  {
    return m_path;
  }

  WebserverApp::WebserverApp(
      std::string rpc_addr,
      fs::path ini_path,
      fs::path lokinet_bin,
      std::string auth_user,
      std::string auth_password)
      : m_rpc_addr{std::move(rpc_addr)}
      , m_basic_auth_credentials{std::move(auth_user) + ":" + std::move(auth_password)}
      , m_internal_shared_secret{dispatch_internal_shared_secret_env()}
      , m_ini{ini_path}
      , m_dispatch_subscription{dispatch_subscription_store_path(ini_path)}
      , m_managed_exit_state{managed_exit_state_store_path(ini_path)}
      , m_lokinet_bin{std::move(lokinet_bin)}
      , m_proc{m_logs}
      , m_managed_exit_runtime{
            m_rpc_addr, managed_exit_runtime_state_path(ini_path), m_internal_shared_secret}
  {
    if (const char* raw = std::getenv("DISPATCH_INTERNAL_AUTH_MAX_SKEW_MS"))
    {
      try
      {
        const auto parsed = std::stoll(raw);
        if (parsed > 0)
          m_internal_auth_max_skew_ms = parsed;
      }
      catch (...)
      {}
    }

    m_dispatch_sync_startup_delay = positive_ms_env(
        "LOKINET_WEBSERVER_DISPATCH_SYNC_STARTUP_DELAY_MS", m_dispatch_sync_startup_delay);
    m_dispatch_sync_interval =
        positive_ms_env("LOKINET_WEBSERVER_DISPATCH_SYNC_INTERVAL_MS", m_dispatch_sync_interval);

    std::string ignored;
    (void)ProcessSupervisor::enable_child_cleanup_for_current_process(&ignored);
    refresh_managed_exit_runtime();
    start_dispatch_sync_thread();
  }

  WebserverApp::~WebserverApp()
  {
    stop_dispatch_sync_thread();
  }

  void
  WebserverApp::refresh_managed_exit_runtime()
  {
    std::lock_guard lock{m_managed_exit_mutex};
    const auto state = read_managed_exit_state(m_managed_exit_state);
    const auto config = managed_exit_config_from_state(state);
    const auto current = m_ini.read();
    const auto mode = inspect_node_mode(current.value("content", ""));
    m_managed_exit_runtime.update_config(config, mode.mode == NodeMode::exit_node);
  }

  void
  WebserverApp::start_dispatch_sync_thread()
  {
    m_dispatch_sync_thread = std::thread([this] { dispatch_sync_loop(); });
  }

  void
  WebserverApp::stop_dispatch_sync_thread()
  {
    {
      std::lock_guard lock{m_dispatch_sync_mutex};
      m_dispatch_sync_stop = true;
    }
    m_dispatch_sync_cv.notify_all();
    if (m_dispatch_sync_thread.joinable())
      m_dispatch_sync_thread.join();
  }

  void
  WebserverApp::wake_dispatch_sync_thread()
  {
    m_dispatch_sync_cv.notify_all();
  }

  void
  WebserverApp::dispatch_sync_loop()
  {
    {
      std::unique_lock lock{m_dispatch_sync_mutex};
      if (m_dispatch_sync_cv.wait_for(lock, m_dispatch_sync_startup_delay, [this] {
            return m_dispatch_sync_stop;
          }))
        return;
    }

    auto rpc_json = [this](std::string_view method, std::optional<json> args = std::nullopt) {
      return omq_request(m_rpc_addr, method, std::move(args));
    };

    while (true)
    {
      {
        std::lock_guard state_lock{m_dispatch_subscription_mutex};
        auto state = read_dispatch_subscription_state(m_dispatch_subscription);
        if (state.value("configured", false))
        {
          const auto result = sync_dispatch_subscription_state(rpc_json, std::move(state));
          if (not write_dispatch_subscription_state(m_dispatch_subscription, result.state))
          {
            std::cerr << "[dispatch-sync] failed to persist background subscription state\n";
          }
          else if (not result.ok && !result.error_message.empty())
          {
            std::cerr << "[dispatch-sync] " << result.error_message << "\n";
          }
        }
      }

      std::unique_lock lock{m_dispatch_sync_mutex};
      if (m_dispatch_sync_cv.wait_for(lock, m_dispatch_sync_interval, [this] { return m_dispatch_sync_stop; }))
        return;
    }
  }

  WebserverApp::DispatchSubscriptionSyncResult
  WebserverApp::sync_dispatch_subscription_state(
      const std::function<std::optional<json>(std::string_view, std::optional<json>)>& rpc_json,
      json state) const
  {
    DispatchSubscriptionSyncResult result;
    result.state = std::move(state);

    const auto subscription_url = result.state.value("subscription_url", std::string{});
    if (subscription_url.empty())
    {
      result.http_status = 400;
      result.error_message = "subscription_url is not configured";
      return result;
    }

    std::string fetch_error;
    const auto feed = fetch_subscription_feed_json(subscription_url, &fetch_error);
    if (not feed)
    {
      result.state["last_error"] = fetch_error;
      result.state["last_apply_error"] = nullptr;
      result.state["apply_status"] = "feed_error";
      result.http_status = 502;
      result.error_message = fetch_error;
      return result;
    }

    assign_dispatch_subscription_feed_metadata(result.state, *feed);
    result.state["feed_status"] = feed->value("status", std::string{});
    const auto feed_version = feed_version_value(*feed);
    result.feed = json{{"subscription_id", feed->value("subscription_id", "")},
                       {"version", feed_version}};

    if (feed->value("status", std::string{}) != "active")
    {
      json managed_items = json::array();
      json selection_preferences = json::object();
      std::string apply_error;
      if (not apply_subscription_candidates(
              rpc_json,
              result.state,
              std::vector<json>{},
              &apply_error,
              &managed_items,
              &selection_preferences))
      {
        result.http_status = 500;
        result.error_message = apply_error;
        return result;
      }

      result.state["feed_status"] = feed->value("status", std::string{});
      result.state["last_sync_at"] = now_timestamp();
      result.state["last_feed_version"] = feed_version;
      result.state["last_error"] = "subscription feed is not active";
      result.state["last_apply_error"] = apply_error.empty() ? json(nullptr) : json(apply_error);
      result.state["apply_status"] = apply_error.empty() ? "cleared" : "pending_rpc";
      result.state["managed_items"] = std::move(managed_items);
      result.state["candidate_items"] = json::array();
      result.state["selection_preferences"] = std::move(selection_preferences);
      result.http_status = 409;
      result.error_message = "subscription feed is not active";
      return result;
    }

    std::vector<json> candidate_items;
    if (not collect_subscription_feed_items(*feed, &candidate_items, &fetch_error))
    {
      result.state["last_error"] = fetch_error;
      result.state["last_apply_error"] = nullptr;
      result.state["apply_status"] = "feed_error";
      result.http_status = 500;
      result.error_message = fetch_error;
      return result;
    }

    std::string apply_error;
    json managed_items = json::array();
    json selection_preferences = json::object();
    if (not apply_subscription_candidates(
            rpc_json,
            result.state,
            candidate_items,
            &apply_error,
            &managed_items,
            &selection_preferences))
    {
      const auto pending_apply_error = apply_error.empty()
          ? std::string{"Lokinet RPC is unavailable. Start lokinet client mode and sync again to apply the subscription."}
          : apply_error;
      result.state["feed_status"] = feed->value("status", std::string{"active"});
      result.state["last_sync_at"] = now_timestamp();
      result.state["last_feed_version"] = feed_version;
      result.state["last_error"] = nullptr;
      result.state["last_apply_error"] = pending_apply_error;
      result.state["apply_status"] = "pending_rpc";
      result.state["candidate_items"] = candidate_items;
      result.state["selection_preferences"] = std::move(selection_preferences);
      result.feed["item_count"] = 0;
      result.feed["candidate_count"] = candidate_items.size();
      result.ok = true;
      result.applied = false;
      result.error_message = pending_apply_error;
      return result;
    }

    result.state["feed_status"] = feed->value("status", std::string{"active"});
    result.state["last_sync_at"] = now_timestamp();
    result.state["last_feed_version"] = feed_version;
    result.state["last_error"] = nullptr;
    result.state["last_apply_error"] = nullptr;
    result.state["apply_status"] = "applied";
    result.feed["item_count"] = managed_items.size();
    result.feed["candidate_count"] = candidate_items.size();
    result.state["managed_items"] = std::move(managed_items);
    result.state["candidate_items"] = std::move(candidate_items);
    result.state["selection_preferences"] = std::move(selection_preferences);
    result.ok = true;
    result.applied = true;
    return result;
  }

  HttpResponse
  WebserverApp::route(const HttpRequest& req)
  {
    if (not is_authorized(req))
    {
      if (not has_valid_basic_auth(req))
        return auth_required();
      return internal_auth_required("missing or invalid internal auth signature");
    }

    auto rpc_json = [this](std::string_view method, std::optional<json> args = std::nullopt) {
      return omq_request(m_rpc_addr, method, std::move(args));
    };
    auto rpc_text = [this](std::string_view method, std::optional<std::string> arg = std::nullopt) {
      return omq_request_raw(m_rpc_addr, method, std::move(arg));
    };

    if (req.method == "GET" && req.path == "/api/health")
      return json_ok(json{{"ok", true}, {"service", "lokinet-webserver"}});

    if (req.method == "GET" && req.path == "/api/status")
    {
      auto status = rpc_json("llarp.status");
      return json_ok(
          json{
              {"rpc_connected", static_cast<bool>(status)},
              {"managed_daemon_running", m_proc.running()},
              {"status", status ? *status : json{}},
          });
    }

    if (req.method == "GET" && req.path == "/api/dispatch/subscription")
    {
      std::lock_guard lock{m_dispatch_subscription_mutex};
      return json_ok(dispatch_subscription_full_view(read_dispatch_subscription_state(m_dispatch_subscription)));
    }

    if (req.method == "PUT" && req.path == "/api/dispatch/subscription")
    {
      auto body = parse_json(req.body);
      if (not body || not body->is_object())
        return json_err(400, "invalid json object");
      if (not body->contains("subscription_url"))
        return json_err(400, "missing subscription_url field");
      if (not (*body)["subscription_url"].is_string())
        return json_err(400, "subscription_url must be a string");

      std::lock_guard lock{m_dispatch_subscription_mutex};
      auto state = read_dispatch_subscription_state(m_dispatch_subscription);
      const auto previous_url = state.value("subscription_url", std::string{});
      const auto next_url = trim_copy((*body)["subscription_url"].get<std::string>());
      const bool changed = previous_url != next_url;

      if (changed)
      {
        state["subscription_url"] = next_url;
        state["configured"] = not next_url.empty();
        state["feed_status"] = nullptr;
        state["last_sync_at"] = nullptr;
        state["last_feed_version"] = nullptr;
        state["last_error"] = nullptr;
        state["last_apply_error"] = nullptr;
        state["selection_preferences"] = json::object();
        clear_dispatch_subscription_feed_metadata(state);

        if (next_url.empty())
        {
          json managed_items = json::array();
          json selection_preferences = json::object();
          std::string apply_error;
          if (not apply_subscription_candidates(
                  rpc_json, state, std::vector<json>{}, &apply_error, &managed_items, &selection_preferences))
          {
            state["apply_status"] = "pending_rpc";
            state["last_apply_error"] = apply_error.empty()
                ? json("Lokinet RPC is unavailable. Saved subscription state was cleared locally.")
                : json(apply_error);
          }
          else
          {
            state["apply_status"] = "cleared";
          }
          state["managed_items"] = std::move(managed_items);
          state["candidate_items"] = json::array();
          state["selection_preferences"] = std::move(selection_preferences);
        }
        else if (state.contains("managed_items") && state["managed_items"].is_array()
                 && not state["managed_items"].empty())
        {
          state["candidate_items"] = state["managed_items"];
          state["apply_status"] = "pending";
          state["last_error"] =
              "subscription URL updated; run sync to replace existing managed exits";
        }
        else
        {
          state["candidate_items"] = json::array();
          state["apply_status"] = "pending";
        }
      }

      if (not write_dispatch_subscription_state(m_dispatch_subscription, state))
        return json_err(500, "failed to persist dispatch subscription");

      if (changed && not next_url.empty())
        wake_dispatch_sync_thread();

      return json_ok(
          json{{"saved", true},
               {"subscription", dispatch_subscription_full_view(state)},
               {"changed", changed},
               {"pending_sync", changed && not next_url.empty()}});
    }

    if (req.method == "GET" && req.path == "/api/dispatch/subscription/status")
    {
      std::lock_guard lock{m_dispatch_subscription_mutex};
      const auto state = read_dispatch_subscription_state(m_dispatch_subscription);
      return json_ok(dispatch_subscription_status_view(state));
    }

    if (req.method == "PUT" && req.path == "/api/dispatch/subscription/selection")
    {
      auto body = parse_json(req.body);
      if (not body || not body->is_object())
        return json_err(400, "invalid json object");
      if (not body->contains("range") || not (*body)["range"].is_string())
        return json_err(400, "range must be a string");

      std::lock_guard lock{m_dispatch_subscription_mutex};
      auto state = read_dispatch_subscription_state(m_dispatch_subscription);
      const auto candidate_items_json =
          state.contains("candidate_items") && state["candidate_items"].is_array()
          ? state["candidate_items"]
          : json::array();
      if (candidate_items_json.empty())
        return json_err(409, "subscription feed has no candidate exits to select");

      const auto range = trim_copy((*body)["range"].get<std::string>());
      if (range.empty())
        return json_err(400, "range must be non-empty");

      std::string mode = "manual";
      if (body->contains("mode"))
      {
        if (not (*body)["mode"].is_string())
          return json_err(400, "mode must be a string");
        mode = trim_copy((*body)["mode"].get<std::string>());
      }
      if (mode != "auto" && mode != "manual")
        return json_err(400, "mode must be auto or manual");

      std::string preferred_exit;
      bool range_exists = false;
      bool preferred_exit_exists = false;
      std::vector<json> candidate_items;
      candidate_items.reserve(candidate_items_json.size());
      for (const auto& item : candidate_items_json)
      {
        if (not item.is_object())
          continue;
        candidate_items.push_back(item);
        if (item.value("range", std::string{}) != range)
          continue;
        range_exists = true;
        if (mode == "manual" && body->contains("exit"))
        {
          if (not (*body)["exit"].is_string())
            return json_err(400, "exit must be a string");
          preferred_exit = trim_copy((*body)["exit"].get<std::string>());
          if (not preferred_exit.empty() && item.value("exit", std::string{}) == preferred_exit)
            preferred_exit_exists = true;
        }
      }

      if (not range_exists)
        return json_err(404, "range was not found in the current candidate pool");
      if (mode == "manual")
      {
        if (preferred_exit.empty())
          return json_err(400, "exit must be provided for manual selection");
        if (not preferred_exit_exists)
          return json_err(404, "selected exit was not found for this range");
      }

      auto selection_preferences =
          state.contains("selection_preferences") && state["selection_preferences"].is_object()
          ? state["selection_preferences"]
          : json::object();
      selection_preferences[range] = json{{"mode", mode},
                                          {"preferred_exit", mode == "manual" ? preferred_exit : ""}};
      state["selection_preferences"] = selection_preferences;

      json managed_items = json::array();
      json sanitized_preferences = json::object();
      std::string apply_error;
      if (not apply_subscription_candidates(
              rpc_json, state, candidate_items, &apply_error, &managed_items, &sanitized_preferences))
      {
        state["managed_items"] = json::array();
        state["selection_preferences"] = std::move(sanitized_preferences);
        state["last_error"] = nullptr;
        state["last_apply_error"] = apply_error.empty()
            ? json("Lokinet RPC is unavailable. Selection was saved locally and will apply after Lokinet starts.")
            : json(apply_error);
        state["apply_status"] = "pending_rpc";
        if (not write_dispatch_subscription_state(m_dispatch_subscription, state))
          return json_err(500, "failed to persist dispatch subscription");
        return json_ok(
            json{{"saved", true},
                 {"range", range},
                 {"subscription", dispatch_subscription_full_view(state)},
                 {"applied_item", nullptr}});
      }

      state["managed_items"] = std::move(managed_items);
      state["selection_preferences"] = std::move(sanitized_preferences);
      state["last_error"] = nullptr;
      state["last_apply_error"] = nullptr;
      state["apply_status"] = "applied";

      if (not write_dispatch_subscription_state(m_dispatch_subscription, state))
        return json_err(500, "failed to persist dispatch subscription");

      json applied_item = nullptr;
      if (state.contains("managed_items") && state["managed_items"].is_array())
      {
        for (const auto& item : state["managed_items"])
        {
          if (item.is_object() && item.value("range", std::string{}) == range)
          {
            applied_item = item;
            break;
          }
        }
      }

      return json_ok(
          json{{"saved", true},
               {"range", range},
               {"subscription", dispatch_subscription_full_view(state)},
               {"applied_item", dispatch_subscription_item_public_view(applied_item)}});
    }

    if (req.method == "POST" && req.path == "/api/dispatch/subscription/sync")
    {
      std::lock_guard lock{m_dispatch_subscription_mutex};
      auto state = read_dispatch_subscription_state(m_dispatch_subscription);
      auto sync = sync_dispatch_subscription_state(rpc_json, std::move(state));
      if (not write_dispatch_subscription_state(m_dispatch_subscription, sync.state))
        return json_err(500, "failed to update dispatch subscription state");
      if (not sync.ok)
        return json_err(sync.http_status, sync.error_message);

      return json_ok(
          json{{"synced", true},
               {"applied", sync.applied},
               {"status", dispatch_subscription_status_view(sync.state)},
               {"feed", sync.feed}});
    }

    if (req.method == "GET" && req.path == "/api/exit/managed")
    {
      std::lock_guard lock{m_managed_exit_mutex};
      const auto state = read_managed_exit_state(m_managed_exit_state);
      return json_ok(managed_exit_state_view(state, m_managed_exit_runtime.snapshot()));
    }

    if (req.method == "PUT" && req.path == "/api/exit/managed")
    {
      auto body = req.body.empty() ? std::optional<json>{json::object()} : parse_json(req.body);
      if (not body || not body->is_object())
        return json_err(400, "invalid json object");

      json state;
      bool identity_changed = false;
      {
        std::lock_guard lock{m_managed_exit_mutex};
        state = read_managed_exit_state(m_managed_exit_state);
        const auto previous = state;

        auto update_string = [&state, body](std::string_view target_key, std::string_view body_key) {
          if (body->contains(std::string{body_key}))
          {
            if ((*body)[std::string{body_key}].is_null())
              state[std::string{target_key}] = "";
            else if ((*body)[std::string{body_key}].is_string())
              state[std::string{target_key}] =
                  trim_copy((*body)[std::string{body_key}].get<std::string>());
            else
              throw std::invalid_argument(fmt::format("{} must be a string", body_key));
          }
        };

        try
        {
          update_string("dispatch_control_url", "dispatch_control_url");
          if (!body->contains("dispatch_control_url"))
            update_string("dispatch_control_url", "dispatch_api_url");
          update_string("traffic_server_url", "traffic_server_url");
          update_string("node_id", "node_id");
          update_string("name", "name");
          update_string("region", "region");
          update_string("exit", "exit");
          update_string("range", "range");

          if (body->contains("priority"))
          {
            const auto& priority = (*body)["priority"];
            if (!priority.is_number_integer() && !priority.is_number_unsigned())
              throw std::invalid_argument("priority must be an integer");
            state["priority"] = std::max(0, priority.get<int>());
          }

          if (body->contains("node_pool_id"))
          {
            const auto& node_pool_id = (*body)["node_pool_id"];
            if (node_pool_id.is_null())
              state["node_pool_id"] = nullptr;
            else if (node_pool_id.is_string())
            {
              const auto pool = trim_copy(node_pool_id.get<std::string>());
              state["node_pool_id"] = pool.empty() ? json(nullptr) : json(pool);
            }
            else
              throw std::invalid_argument("node_pool_id must be a string or null");
          }
        }
        catch (const std::invalid_argument& ex)
        {
          return json_err(400, ex.what());
        }

        for (const auto* key :
             {"dispatch_control_url", "node_id", "name", "region", "exit", "range", "priority", "node_pool_id"})
        {
          if (state[key] != previous[key])
          {
            identity_changed = true;
            break;
          }
        }

        state = sanitize_managed_exit_state(std::move(state), m_managed_exit_state.path());
        if (identity_changed)
        {
          state["registered"] = false;
          state["last_registration_error"] = nullptr;
        }

        if (not write_managed_exit_state(m_managed_exit_state, state))
          return json_err(500, "failed to persist managed exit configuration");
      }

      refresh_managed_exit_runtime();
      return json_ok(
          json{{"saved", true}, {"managed_exit", managed_exit_state_view(state, m_managed_exit_runtime.snapshot())}});
    }

    if (req.method == "POST" && req.path == "/api/exit/managed/register")
    {
      json state;
      {
        std::lock_guard lock{m_managed_exit_mutex};
        state = read_managed_exit_state(m_managed_exit_state);
      }

      const auto config = managed_exit_config_from_state(state);
      const auto current = m_ini.read();
      const auto mode = inspect_node_mode(current.value("content", ""));
      if (mode.mode != NodeMode::exit_node)
        return json_err(409, "managed exit registration requires ExitNode mode");

      if (config.dispatch_control_url.empty() || config.traffic_server_url.empty() || config.node_id.empty()
          || config.name.empty() || config.region.empty() || config.exit.empty() || config.range.empty())
        return json_err(
            400,
            "dispatch_control_url, traffic_server_url, node_id, name, region, exit, and range are required");

      std::string request_error;
      const auto registration = signed_json_request(
          config.dispatch_control_url,
          "PUT",
          fmt::format("/internal/exit-nodes/{}", config.node_id),
          json{{"name", config.name},
               {"region", config.region},
               {"exit", config.exit},
               {"range", config.range},
               {"priority", config.priority},
               {"node_pool_id", config.node_pool_id ? json(*config.node_pool_id) : json(nullptr)},
               {"source", "self_hosted"}},
          m_internal_shared_secret,
          &request_error);

      if (not registration)
      {
        m_managed_exit_runtime.note_registration_result(false, request_error);
        return json_err(
            502,
            request_error.empty() ? "failed to register exit node with dispatch_control" : request_error);
      }

      {
        std::lock_guard lock{m_managed_exit_mutex};
        auto updated = read_managed_exit_state(m_managed_exit_state);
        updated["registered"] = true;
        updated["last_registration_at"] = now_timestamp();
        updated["last_registration_error"] = nullptr;
        if (not write_managed_exit_state(m_managed_exit_state, updated))
          return json_err(500, "failed to persist managed exit registration state");
        state = std::move(updated);
      }

      refresh_managed_exit_runtime();
      m_managed_exit_runtime.note_registration_result(true);
      return json_ok(
          json{{"registered", true},
               {"managed_exit", managed_exit_state_view(state, m_managed_exit_runtime.snapshot())},
               {"dispatch", *registration}});
    }

    if (req.method == "POST" && req.path == "/api/exit/managed/unregister")
    {
      json state;
      {
        std::lock_guard lock{m_managed_exit_mutex};
        state = read_managed_exit_state(m_managed_exit_state);
      }

      const auto dispatch_control_url = trim_copy(
          state.value(
              "dispatch_control_url",
              state.value("dispatch_api_url", std::string{})));
      const auto node_id = trim_copy(state.value("node_id", std::string{}));
      if (dispatch_control_url.empty() || node_id.empty())
        return json_err(400, "dispatch_control_url and node_id are required");

      std::string request_error;
      const auto disable = signed_json_request(
          dispatch_control_url,
          "POST",
          fmt::format("/internal/exit-nodes/{}/disable", node_id),
          json::object(),
          m_internal_shared_secret,
          &request_error);
      if (not disable && request_error.find("exit node not found") == std::string::npos)
      {
        m_managed_exit_runtime.note_registration_result(true, request_error);
        return json_err(
            502,
            request_error.empty() ? "failed to disable exit node in dispatch_control" : request_error);
      }

      {
        std::lock_guard lock{m_managed_exit_mutex};
        auto updated = read_managed_exit_state(m_managed_exit_state);
        updated["registered"] = false;
        updated["last_registration_error"] = nullptr;
        if (not write_managed_exit_state(m_managed_exit_state, updated))
          return json_err(500, "failed to persist managed exit registration state");
        state = std::move(updated);
      }

      refresh_managed_exit_runtime();
      m_managed_exit_runtime.note_registration_result(false);
      return json_ok(
          json{{"registered", false},
               {"managed_exit", managed_exit_state_view(state, m_managed_exit_runtime.snapshot())},
               {"dispatch", disable ? *disable : json{{"ok", true}, {"disabled", true}, {"missing_remote", true}}}});
    }

    if (req.method == "GET" && req.path == "/api/exit/setup")
    {
      const auto config = m_ini.read();
      return json_ok(to_json(inspect_exit_system(config.value("content", ""))));
    }

    if (req.method == "POST" && req.path == "/api/exit/setup")
    {
      const auto config = m_ini.read();
      const auto body = req.body.empty() ? std::optional<json>{json::object()} : parse_json(req.body);
      if (req.body.size() && (!body || !body->is_object()))
        return json_err(400, "invalid json object");

      std::optional<std::string> outbound_interface = std::nullopt;
      if (body && body->contains("outbound_interface"))
        outbound_interface = (*body)["outbound_interface"].get<std::string>();

      return json_ok(to_json(apply_exit_system(config.value("content", ""), outbound_interface)));
    }

    if (req.method == "POST" && req.path == "/api/node-mode")
    {
      auto body = req.body.empty() ? std::optional<json>{json::object()} : parse_json(req.body);
      if (not body || not body->is_object())
        return json_err(400, "invalid json object");
      if (not body->contains("mode"))
        return json_err(400, "missing mode field");

      const auto mode_value = (*body)["mode"].get<std::string>();
      const auto mode = parse_node_mode(mode_value);
      if (not mode)
        return json_err(400, "mode must be Client or ExitNode");

      const bool restart = body->value("restart", true);
      const bool apply_system = body->value("apply_system", *mode == NodeMode::exit_node);
      std::optional<std::string> outbound_interface = std::nullopt;
      if (body->contains("outbound_interface"))
        outbound_interface = trim_copy((*body)["outbound_interface"].get<std::string>());

      bool generated_config = false;
      std::string preflight_error;
      if (!ensure_config_preflight_ready(m_lokinet_bin, m_ini.path(), &generated_config, &preflight_error))
        return json_err(500, preflight_error);

      const auto current = m_ini.read();
      auto updated = configure_node_mode(current.value("content", ""), *mode);
      if (!validate_config_for_role(m_ini.path(), updated.content, &preflight_error))
        return json_err(500, preflight_error);
      if (not m_ini.write(updated.content))
        return json_err(500, "failed to write config");
      refresh_managed_exit_runtime();

      auto system = inspect_exit_system(updated.content);
      if (*mode == NodeMode::exit_node && apply_system)
        system = apply_exit_system(updated.content, outbound_interface);

      if (restart)
      {
        std::string restart_error;
        if (!restart_lokinet(rpc_json, &restart_error, outbound_interface))
          return json_err(500, restart_error.empty() ? "failed to restart lokinet" : restart_error);
      }

      return json_ok(json{
          {"saved", true},
          {"config_generated", generated_config},
          {"mode", std::string{node_mode_name(*mode)}},
          {"restart_requested", restart},
          {"apply_system_requested", apply_system},
          {"system_applied", system.applied},
          {"changes", updated.changes},
          {"config", to_json(updated.config)},
          {"system", to_json(system)},
      });
    }

    if (req.method == "GET" && req.path == "/api/rpc/version")
    {
      auto r = rpc_json("llarp.version");
      if (not r)
        return json_err(500, "rpc failed");
      return json_ok(*r);
    }

    if (req.method == "GET" && req.path == "/api/rpc/get_status")
    {
      auto r = rpc_json("llarp.get_status");
      if (not r)
        return json_err(500, "rpc failed");
      return json_ok(*r);
    }

    if (req.method == "POST" && req.path == "/api/rpc/config")
    {
      auto body = req.body.empty() ? std::optional<json>{json::object()} : parse_json(req.body);
      if (not body || not body->is_object())
        return json_err(400, "invalid json object");

      json payload = json::object();
      if (body->contains("override"))
        payload["override"] = (*body)["override"];
      if (body->contains("reload"))
        payload["reload"] = (*body)["reload"];

      auto r = rpc_json("llarp.config", payload);
      if (not r)
        return json_err(500, "rpc failed");
      return json_ok(*r);
    }

    if (req.method == "POST" && req.path == "/api/rpc/logs")
    {
      auto body = req.body.empty() ? std::optional<json>{json::object()} : parse_json(req.body);
      if (not body || not body->is_object())
        return json_err(400, "invalid json object");

      const auto endpoint = body->value("endpoint", "unsubscribe");
      auto r = rpc_text("llarp.logs", endpoint);
      if (not r)
        return json_err(500, "rpc failed");
      return json_ok(json{{"reply", *r}});
    }

    if (req.method == "POST" && req.path == "/api/rpc/dns_query")
    {
      auto body = parse_json(req.body);
      if (not body || not body->is_object())
        return json_err(400, "invalid json object");
      if (not body->contains("qname"))
        return json_err(400, "missing qname field");

      json payload = json::object();
      payload["qname"] = (*body)["qname"];
      if (body->contains("qtype"))
        payload["qtype"] = (*body)["qtype"];
      if (body->contains("endpoint"))
        payload["endpoint"] = (*body)["endpoint"];

      auto r = rpc_json("llarp.dns_query", payload);
      if (not r)
        return json_err(500, "rpc failed");
      return json_ok(*r);
    }

    if (req.method == "POST" && req.path == "/api/rpc/lookup_snode")
    {
      auto body = parse_json(req.body);
      if (not body || not body->is_object())
        return json_err(400, "invalid json object");
      if (not body->contains("snode"))
        return json_err(400, "missing snode field");

      json payload = json::object();
      payload["snode"] = (*body)["snode"];
      auto r = rpc_json("llarp.lookup_snode", payload);
      if (not r)
        return json_err(500, "rpc failed");
      return json_ok(*r);
    }

    if (req.method == "POST" && req.path == "/api/rpc/endpoint")
    {
      auto body = parse_json(req.body);
      if (not body || not body->is_object())
        return json_err(400, "invalid json object");
      if (not body->contains("kill"))
        return json_err(400, "missing kill field");

      json payload = json::object();
      payload["kill"] = (*body)["kill"];
      if (body->contains("endpoint"))
        payload["endpoint"] = (*body)["endpoint"];

      auto r = rpc_json("llarp.endpoint", payload);
      if (not r)
        return json_err(500, "rpc failed");
      return json_ok(*r);
    }

    if (req.method == "POST" && req.path == "/api/rpc/quic_connect")
    {
      auto body = parse_json(req.body);
      if (not body || not body->is_object())
        return json_err(400, "invalid json object");

      auto r = rpc_json("llarp.quic_connect", *body);
      if (not r)
        return json_err(500, "rpc failed");
      return json_ok(*r);
    }

    if (req.method == "POST" && req.path == "/api/rpc/quic_listener")
    {
      auto body = parse_json(req.body);
      if (not body || not body->is_object())
        return json_err(400, "invalid json object");

      auto r = rpc_json("llarp.quic_listener", *body);
      if (not r)
        return json_err(500, "rpc failed");
      return json_ok(*r);
    }

    if (req.method == "POST" && req.path == "/api/lokinet/start")
    {
      fs::path config = m_ini.path();
      std::optional<std::string> outbound_interface = std::nullopt;
      if (auto body = parse_json(req.body))
      {
        if (body->contains("config_path"))
          config = (*body)["config_path"].get<std::string>();
        if (body->contains("outbound_interface"))
          outbound_interface = trim_copy((*body)["outbound_interface"].get<std::string>());
      }

      bool config_generated = false;
      ExitSystemStatus exit_system;
      std::string prepare_error;
      if (!ensure_startup_ready(
              m_lokinet_bin,
              config,
              outbound_interface,
              &config_generated,
              &exit_system,
              &prepare_error))
        return json_err(500, prepare_error);

      const bool started = m_proc.start(m_lokinet_bin, config);
      if (!started)
        return json_err(500, fmt::format("lokinet exited during startup; check config at {}", config.string()));
      return json_ok(
          json{
              {"started", started},
              {"config_generated", config_generated},
              {"managed_daemon_running", m_proc.running()},
              {"binary", m_lokinet_bin.string()},
              {"config", config.string()},
              {"exit_system", to_json(exit_system)},
          });
    }

    if (req.method == "POST" && req.path == "/api/lokinet/stop")
    {
      auto r = rpc_json("llarp.halt");
      std::string stop_error;
      bool managed_stopped = true;
      if (m_proc.running())
        managed_stopped = m_proc.stop(&stop_error);

      const bool ok = managed_stopped && (static_cast<bool>(r) || stop_error.empty());
      return json_ok(json{
          {"ok", ok},
          {"managed_daemon_running", m_proc.running()},
          {"rpc_reply", r ? *r : json{}},
          {"stop_error", stop_error},
      });
    }

    if (req.method == "GET" && req.path == "/api/config")
      return json_ok(m_ini.read());

    if (req.method == "GET" && req.path == "/api/config/schema")
    {
      bool refresh = false;
      const auto qpos = req.target.find('?');
      if (qpos != std::string::npos)
      {
        const auto query = req.target.substr(qpos + 1);
        if (query.find("refresh=1") != std::string::npos || query.find("refresh=true") != std::string::npos)
          refresh = true;
      }
      try
      {
        return json_ok(json{{"ok", true}, {"schema", get_config_schema(refresh)}});
      }
      catch (const std::exception& ex)
      {
        return json_err(500, fmt::format("schema generation failed: {}", ex.what()));
      }
    }

    if (req.method == "PUT" && req.path == "/api/config")
    {
      auto body = parse_json(req.body);
      if (not body || not body->contains("content"))
        return json_err(400, "missing content field");

      const bool ok = m_ini.write((*body)["content"].get<std::string>());
      if (not ok)
        return json_err(500, "failed to write config");
      refresh_managed_exit_runtime();

      if (body->value("restart", false))
      {
        std::string restart_error;
        if (!restart_lokinet(rpc_json, &restart_error))
          return json_err(500, restart_error.empty() ? "failed to restart lokinet" : restart_error);
      }

      return json_ok(json{{"saved", true}, {"path", m_ini.path().string()}});
    }

    if (req.method == "GET" && req.path == "/api/logs")
      return json_ok(json{{"lines", m_logs.snapshot()}});

    if (req.method == "GET" && req.path == "/api/exits")
    {
      auto status = rpc_json("llarp.status");
      if (not status)
        return json_err(500, "rpc unavailable");
      try
      {
        const auto& exits = status->at("result").at("services").at("default").at("exitMap");
        return json_ok(json{{"exitMap", exits}});
      }
      catch (const std::exception& ex)
      {
        return json_err(500, fmt::format("failed to parse exit map: {}", ex.what()));
      }
    }

    if ((req.method == "GET" || req.method == "POST") && req.path == "/api/managed-exit/sessions")
    {
      json payload = json{{"endpoint", "default"}};
      if (req.method == "POST" && !req.body.empty())
      {
        auto body = parse_json(req.body);
        if (!body || !body->is_object())
          return json_err(400, "invalid json object");
        if (body->contains("endpoint") && (*body)["endpoint"].is_string())
          payload["endpoint"] = (*body)["endpoint"].get<std::string>();
        if (body->contains("token_id") && (*body)["token_id"].is_string())
          payload["token_id"] = (*body)["token_id"].get<std::string>();
      }

      auto r = rpc_json("llarp.exit_sessions", payload);
      if (not r)
        return json_err(500, "rpc failed");
      return json_ok(*r);
    }

    if (req.method == "POST" && req.path == "/api/managed-exit/kick")
    {
      auto body = parse_json(req.body);
      if (!body || !body->is_object())
        return json_err(400, "invalid json object");

      json payload{{"endpoint", body->value("endpoint", std::string{"default"})}};
      const bool hasTokenId = body->contains("token_id") && (*body)["token_id"].is_string()
          && !(*body)["token_id"].get<std::string>().empty();
      const bool hasSessionIds = body->contains("session_ids") && (*body)["session_ids"].is_array()
          && !(*body)["session_ids"].empty();

      if (!hasTokenId && !hasSessionIds)
        return json_err(400, "token_id or session_ids is required");

      if (hasTokenId)
        payload["token_id"] = (*body)["token_id"].get<std::string>();
      if (hasSessionIds)
        payload["session_ids"] = (*body)["session_ids"];

      auto r = rpc_json("llarp.exit_kick", payload);
      if (not r)
        return json_err(500, "rpc failed");
      return json_ok(*r);
    }

    if (req.method == "POST" && req.path == "/api/exits")
    {
      auto body = parse_json(req.body);
      if (not body || not body->contains("exit"))
        return json_err(400, "missing exit field");

      std::string error;
      const auto r = add_exit_mapping(
          rpc_json,
          (*body)["exit"].get<std::string>(),
          body->value("token", ""),
          body->contains("range")
              ? std::optional<std::string_view>{(*body)["range"].get_ref<const std::string&>()}
              : std::nullopt,
          &error);
      if (not r)
        return json_err(500, error.empty() ? "rpc failed" : error);
      return json_ok(*r);
    }

    if (req.method == "DELETE" && req.path == "/api/exits")
    {
      auto body = parse_json(req.body);
      std::string error;
      const auto r = remove_exit_mapping(
          rpc_json,
          body && body->contains("range")
              ? std::optional<std::string_view>{(*body)["range"].get_ref<const std::string&>()}
              : std::nullopt,
          &error);
      if (not r)
        return json_err(500, error.empty() ? "rpc failed" : error);
      return json_ok(*r);
    }

    if (req.method == "GET")
    {
      if (auto maybe = load_static(req.path))
        return *maybe;
    }

    return json_err(404, "not found");
  }

  std::optional<json>
  WebserverApp::parse_json(const std::string& body)
  {
    if (body.empty())
      return std::nullopt;
    try
    {
      return json::parse(body);
    }
    catch (...)
    {
      return std::nullopt;
    }
  }

  HttpResponse
  WebserverApp::json_ok(json body)
  {
    return HttpResponse{200, "application/json", body.dump()};
  }

  HttpResponse
  WebserverApp::json_err(int status, std::string message)
  {
    return HttpResponse{status, "application/json", json{{"error", std::move(message)}}.dump()};
  }

  std::string
  WebserverApp::guess_content_type(const std::string& p)
  {
    if (p.ends_with(".html"))
      return "text/html; charset=utf-8";
    if (p.ends_with(".js"))
      return "application/javascript";
    if (p.ends_with(".css"))
      return "text/css";
    if (p.ends_with(".json"))
      return "application/json";
    if (p.ends_with(".svg"))
      return "image/svg+xml";
    return "application/octet-stream";
  }

  bool
  WebserverApp::stop_lokinet(
      const std::function<std::optional<json>(std::string_view, std::optional<json>)>& rpc_json,
      std::string* error)
  {
    const bool rpc_halted = static_cast<bool>(rpc_json("llarp.halt", std::nullopt));
    if (rpc_halted)
      std::this_thread::sleep_for(std::chrono::milliseconds(800));

    if (m_proc.running())
      return m_proc.stop(error);

    if (rpc_halted)
      return true;

    if (error)
      *error = "rpc unavailable and no managed lokinet child is running";
    return false;
  }

  bool
  WebserverApp::restart_lokinet(
      const std::function<std::optional<json>(std::string_view, std::optional<json>)>& rpc_json,
      std::string* error,
      std::optional<std::string> outbound_interface)
  {
    bool ignored_generated = false;
    std::string prepare_error;
    if (!ensure_startup_ready(
            m_lokinet_bin,
            m_ini.path(),
            std::move(outbound_interface),
            &ignored_generated,
            nullptr,
            &prepare_error))
    {
      if (error)
        *error = std::move(prepare_error);
      return false;
    }

    std::string stop_error;
    if (m_proc.running() || rpc_json("llarp.get_status", std::nullopt))
    {
      if (!stop_lokinet(rpc_json, &stop_error))
      {
        if (error)
          *error = std::move(stop_error);
        return false;
      }
    }

    if (!m_proc.start(m_lokinet_bin, m_ini.path()))
    {
      if (error)
        *error = fmt::format(
            "lokinet exited during startup; check config at {}", m_ini.path().string());
      return false;
    }
    return true;
  }

  bool
  WebserverApp::is_authorized(const HttpRequest& req) const
  {
    if (!has_valid_basic_auth(req))
      return false;

    if (requires_internal_auth(req) && !has_valid_internal_auth(req))
      return false;

    return true;
  }

  bool
  WebserverApp::has_valid_basic_auth(const HttpRequest& req) const
  {
    const auto auth = find_header_value(req, "Authorization");
    if (not auth)
      return false;

    const auto scheme_end = auth->find_first_of(" \t");
    if (scheme_end == std::string_view::npos)
      return false;
    if (not iequals(auth->substr(0, scheme_end), "Basic"))
      return false;

    const auto token_begin = auth->find_first_not_of(" \t", scheme_end);
    if (token_begin == std::string_view::npos)
      return false;

    const auto token = trim_copy(std::string{auth->substr(token_begin)});
    if (token.empty() || not oxenc::is_base64(token))
      return false;

    return oxenc::from_base64(token) == m_basic_auth_credentials;
  }

  bool
  WebserverApp::requires_internal_auth(const HttpRequest& req) const
  {
    return req.path.rfind("/api/managed-exit/", 0) == 0;
  }

  bool
  WebserverApp::has_valid_internal_auth(const HttpRequest& req) const
  {
    if (!requires_internal_auth(req))
      return true;

    if (m_internal_shared_secret.empty())
      return false;

    const auto timestamp = find_header_value(req, "x-dispatch-timestamp");
    const auto body_sha256 = find_header_value(req, "x-dispatch-content-sha256");
    const auto signature = find_header_value(req, "x-dispatch-signature");
    if (!timestamp || !body_sha256 || !signature)
      return false;

    int64_t timestamp_ms = 0;
    try
    {
      timestamp_ms = std::stoll(std::string{*timestamp});
    }
    catch (...)
    {
      return false;
    }

    const auto now_ms = std::chrono::duration_cast<std::chrono::milliseconds>(
                            std::chrono::system_clock::now().time_since_epoch())
                            .count();
    if (std::llabs(now_ms - timestamp_ms) > m_internal_auth_max_skew_ms)
      return false;

    const auto expected_body_sha256 = sha256_hex(req.body);
    if (!secure_hex_equal(trim_copy(std::string{*body_sha256}), expected_body_sha256))
      return false;

    const auto expected_signature = hmac_sha256_hex(
        m_internal_shared_secret,
        signature_payload(req.method, req.target, *timestamp, expected_body_sha256));
    return secure_hex_equal(trim_copy(std::string{*signature}), expected_signature);
  }

  HttpResponse
  WebserverApp::auth_required() const
  {
    HttpResponse res =
        json_err(401, "authentication required");
    res.headers.emplace_back(
        "WWW-Authenticate", fmt::format("Basic realm=\"{}\"", kAuthRealm));
    return res;
  }

  HttpResponse
  WebserverApp::internal_auth_required(std::string message) const
  {
    return json_err(401, std::move(message));
  }

  std::optional<HttpResponse>
  WebserverApp::load_static(const std::string& path)
  {
    const fs::path dist = fs::path{"webserver/webgui/dist"};
    auto rel = normalize_static_relative_path(path);
    if (not rel)
      return std::nullopt;

    fs::path file = dist / *rel;
    if (fs::is_directory(file))
      file /= "index.html";
    const auto asset_key = file.lexically_relative(dist).generic_string();

    if (fs::exists(file) && fs::is_regular_file(file))
    {
      std::ifstream in{file, std::ios::binary};
      std::stringstream ss;
      ss << in.rdbuf();
      HttpResponse res;
      res.status = 200;
      res.contentType = guess_content_type(file.string());
      res.body = ss.str();
      return res;
    }

    if (fs::exists(dist / "index.html"))
    {
      std::ifstream in{dist / "index.html", std::ios::binary};
      std::stringstream ss;
      ss << in.rdbuf();
      return HttpResponse{200, "text/html; charset=utf-8", ss.str()};
    }

#ifdef LOKINET_EMBED_WEBGUI
    if (auto embedded = find_embedded_webgui_asset(asset_key))
      return HttpResponse{200, guess_content_type(asset_key), std::string{*embedded}};

    if (auto embedded_index = find_embedded_webgui_asset("index.html"))
      return HttpResponse{200, "text/html; charset=utf-8", std::string{*embedded_index}};
#endif

    if (path == "/" || path == "/index.html")
      return HttpResponse{200, "text/html; charset=utf-8", std::string{kEmbeddedIndexHtml}};

    return std::nullopt;
  }

  json
  WebserverApp::get_config_schema(bool refresh)
  {
    std::lock_guard lock{m_schema_mutex};
    if (!refresh && m_schema_cache)
      return *m_schema_cache;

    auto built = build_config_schema();
    if (!built)
      throw std::runtime_error{"unable to derive schema from lokinet --generate"};
    m_schema_cache = std::move(*built);
    return *m_schema_cache;
  }

  std::optional<json>
  WebserverApp::build_config_schema() const
  {
    const auto base = fs::temp_directory_path();
    const auto uniq = fmt::format(
        "lokinet-webserver-schema-{}-{}",
        std::hash<std::thread::id>{}(std::this_thread::get_id()),
        std::chrono::duration_cast<std::chrono::milliseconds>(
            std::chrono::system_clock::now().time_since_epoch())
            .count());
    fs::path tmpdir = base / uniq;
    fs::create_directories(tmpdir);
    fs::path out = tmpdir / "generated.ini";

    auto child = ProcessSupervisor::spawn(
        {m_lokinet_bin.string(), "--generate", "--config", out.string()},
        false,
        false);
    if (not child)
    {
      fs::remove_all(tmpdir);
      return std::nullopt;
    }

    const auto exit_code = child->wait(std::chrono::milliseconds(3000));
    std::optional<json> parsed;
    if (exit_code && *exit_code == 0)
    {
      parsed = parse_generated_ini_schema(out);
      if (parsed)
        normalize_schema_defaults(*parsed);
    }
    fs::remove_all(tmpdir);
    return parsed;
  }

}  // namespace lokinet::webserver
