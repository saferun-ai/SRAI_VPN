#include <atomic>
#include <chrono>
#include <csignal>
#include <future>
#include <iostream>
#include <mutex>
#include <string>
#include <thread>
#include <unordered_map>
#include <unordered_set>
#include <vector>

#include <cxxopts.hpp>
#include <nlohmann/json.hpp>
#include <oxenmq/oxenmq.h>

namespace
{
  using json = nlohmann::json;

  std::atomic<bool> g_Running = true;

  void
  HandleSignal(int)
  {
    g_Running = false;
  }

  struct Config
  {
    std::string listen = "tcp://127.0.0.1:1199";
    bool verbose = false;
    std::vector<std::string> sessions;
  };

  struct Session
  {
    std::string sessionID;
    std::string tokenID;
    uint64_t txBytes = 0;
    uint64_t rxBytes = 0;
    std::string authType = "lmq";
    std::string remote = "mock-client.loki";
  };

  struct State
  {
    std::mutex mutex;
    std::unordered_map<std::string, std::string> exitMap;
    std::vector<Session> sessions;
  };

  std::optional<Session>
  ParseSession(std::string_view raw)
  {
    Session session;
    std::vector<std::string> parts;
    size_t start = 0;
    while (start <= raw.size())
    {
      const auto end = raw.find(':', start);
      parts.emplace_back(raw.substr(start, end == std::string_view::npos ? raw.size() - start : end - start));
      if (end == std::string_view::npos)
        break;
      start = end + 1;
    }

    if (parts.size() < 4)
      return std::nullopt;

    session.sessionID = parts[0];
    session.tokenID = parts[1];
    try
    {
      session.txBytes = std::stoull(parts[2]);
      session.rxBytes = std::stoull(parts[3]);
    }
    catch (...)
    {
      return std::nullopt;
    }

    if (parts.size() > 4 && !parts[4].empty())
      session.authType = parts[4];
    if (parts.size() > 5 && !parts[5].empty())
      session.remote = parts[5];

    if (session.sessionID.empty() || session.tokenID.empty())
      return std::nullopt;

    return session;
  }

  Config
  ParseArgs(int argc, char* argv[])
  {
    Config config;
    cxxopts::Options opts("lokinet-rpc-mock", "Minimal Lokinet RPC mock for webserver smoke tests");
    opts.add_options()("h,help", "show help")(
        "v,verbose", "verbose logging", cxxopts::value<bool>()->default_value("false"))(
        "listen", "oxenmq bind address", cxxopts::value<std::string>())(
        "session", "mock session sessionID:tokenID:txBytes:rxBytes[:authType[:remote]]", cxxopts::value<std::vector<std::string>>());

    const auto result = opts.parse(argc, argv);
    if (result.count("help"))
    {
      std::cout << opts.help() << std::endl;
      std::exit(0);
    }

    if (result.count("listen"))
      config.listen = result["listen"].as<std::string>();
    config.verbose = result["verbose"].as<bool>();
    if (result.count("session"))
      config.sessions = result["session"].as<std::vector<std::string>>();
    return config;
  }

  json
  MakeStatus(State& state)
  {
    std::lock_guard lock{state.mutex};
    json exitMap = json::object();
    for (const auto& [range, exit] : state.exitMap)
      exitMap[range] = exit;

    return json{
        {"error", nullptr},
        {"result",
         json{{"services", json{{"default", json{{"exitMap", std::move(exitMap)}}}}}}}};
  }
}  // namespace

int
main(int argc, char* argv[])
{
  const auto config = ParseArgs(argc, argv);
  std::signal(SIGINT, HandleSignal);
  std::signal(SIGTERM, HandleSignal);

  State state;
  for (const auto& raw : config.sessions)
  {
    if (const auto parsed = ParseSession(raw))
      state.sessions.push_back(*parsed);
  }

  oxenmq::OxenMQ omq{
      [](oxenmq::LogLevel lvl, const char* file, int line, std::string msg) {
        std::cout << lvl << " [" << file << ":" << line << "] " << msg << std::endl;
      },
      config.verbose ? oxenmq::LogLevel::debug : oxenmq::LogLevel::warn};

  auto llarp = omq.add_category("llarp", oxenmq::AuthLevel::none);
  llarp.add_request_command("status", [&state](oxenmq::Message& msg) {
    msg.send_reply(MakeStatus(state).dump());
  });
  llarp.add_request_command("exit", [&state, verbose = config.verbose](oxenmq::Message& msg) {
    json payload = json::object();
    if (!msg.data.empty() && !msg.data[0].empty())
    {
      try
      {
        payload = json::parse(msg.data[0]);
      }
      catch (const std::exception& ex)
      {
        msg.send_reply(
            json{{"error", std::string{"invalid json: "} + ex.what()}, {"result", nullptr}}.dump());
        return;
      }
    }

    json result = json::object();
    {
      std::lock_guard lock{state.mutex};
      if (payload.value("unmap", false))
      {
        if (payload.contains("range") && payload["range"].is_string())
          state.exitMap.erase(payload["range"].get<std::string>());
        else
          state.exitMap.clear();
        result["unmapped"] = true;
      }
      else
      {
        const auto range = payload.value("range", std::string{"0.0.0.0/0"});
        const auto exit = payload.value("exit", std::string{});
        state.exitMap[range] = exit;
        result["mapped"] = true;
        result["range"] = range;
        result["exit"] = exit;
      }

      json exitMap = json::object();
      for (const auto& [range, exit] : state.exitMap)
        exitMap[range] = exit;
      result["exitMap"] = std::move(exitMap);
    }

    if (verbose)
      std::cout << "[lokinet-rpc-mock] llarp.exit payload=" << payload.dump() << std::endl;

    msg.send_reply(json{{"error", nullptr}, {"result", std::move(result)}}.dump());
  });
  llarp.add_request_command("exit_sessions", [&state](oxenmq::Message& msg) {
    json payload = json::object();
    if (!msg.data.empty() && !msg.data[0].empty())
    {
      try
      {
        payload = json::parse(msg.data[0]);
      }
      catch (const std::exception& ex)
      {
        msg.send_reply(
            json{{"error", std::string{"invalid json: "} + ex.what()}, {"result", nullptr}}.dump());
        return;
      }
    }

    const auto tokenID = payload.value("token_id", std::string{});
    json sessions = json::array();
    {
      std::lock_guard lock{state.mutex};
      for (const auto& session : state.sessions)
      {
        if (!tokenID.empty() && session.tokenID != tokenID)
          continue;
        sessions.push_back(json{
            {"sessionID", session.sessionID},
            {"tokenID", session.tokenID},
            {"txBytes", session.txBytes},
            {"rxBytes", session.rxBytes},
            {"authType", session.authType},
            {"remote", session.remote},
        });
      }
    }

    msg.send_reply(
        json{{"error", nullptr},
             {"result", json{{"endpoint", payload.value("endpoint", std::string{"default"})}, {"sessions", std::move(sessions)}}}}
            .dump());
  });
  llarp.add_request_command("exit_kick", [&state](oxenmq::Message& msg) {
    json payload = json::object();
    if (!msg.data.empty() && !msg.data[0].empty())
    {
      try
      {
        payload = json::parse(msg.data[0]);
      }
      catch (const std::exception& ex)
      {
        msg.send_reply(
            json{{"error", std::string{"invalid json: "} + ex.what()}, {"result", nullptr}}.dump());
        return;
      }
    }

    const auto tokenID = payload.value("token_id", std::string{});
    std::unordered_set<std::string> sessionIDs;
    if (payload.contains("session_ids") && payload["session_ids"].is_array())
    {
      for (const auto& item : payload["session_ids"])
      {
        if (item.is_string())
          sessionIDs.insert(item.get<std::string>());
      }
    }

    size_t removed = 0;
    {
      std::lock_guard lock{state.mutex};
      auto itr = state.sessions.begin();
      while (itr != state.sessions.end())
      {
        const bool matchToken = !tokenID.empty() && itr->tokenID == tokenID;
        const bool matchSession = sessionIDs.count(itr->sessionID) > 0;
        if (!matchToken && !matchSession)
        {
          ++itr;
          continue;
        }
        itr = state.sessions.erase(itr);
        ++removed;
      }
    }

    msg.send_reply(
        json{{"error", nullptr},
             {"result",
              json{{"removed", removed},
                   {"endpoint", payload.value("endpoint", std::string{"default"})},
                   {"token_id", tokenID}}}}
            .dump());
  });

  std::promise<bool> bindPromise;
  auto bindFuture = bindPromise.get_future();
  omq.listen_plain(
      config.listen,
      [](std::string_view, std::string_view, bool) { return oxenmq::AuthLevel::none; },
      [&bindPromise](bool success) { bindPromise.set_value(success); });
  omq.start();

  if (!bindFuture.get())
  {
    std::cerr << "failed to bind lokinet-rpc-mock on " << config.listen << std::endl;
    return 1;
  }

  std::cout << "[lokinet-rpc-mock] listening on " << config.listen << std::endl;
  while (g_Running)
    std::this_thread::sleep_for(std::chrono::milliseconds{200});

  std::cout << "[lokinet-rpc-mock] shutting down" << std::endl;
  return 0;
}
