#include "http_server_libuv.hpp"
#include "process_supervisor.hpp"
#include "webserver_app.hpp"

#include <llarp/constants/files.hpp>

#include <chrono>
#include <cstdlib>
#include <cstdint>
#include <filesystem>
#include <iostream>
#include <optional>
#include <string>
#include <string_view>
#include <thread>
#include <vector>

#ifndef _WIN32
#  include <unistd.h>
#endif

namespace
{
  constexpr uint16_t default_port = 18080;
  constexpr std::string_view default_host = "127.0.0.1";
  constexpr std::string_view default_rpc = "tcp://127.0.0.1:1190";
  constexpr std::string_view default_user = "admin";
  constexpr std::string_view default_pwd = "a1b2c3d4";
  constexpr std::chrono::milliseconds start_wait_timeout{5000};
  constexpr std::chrono::milliseconds stop_wait_timeout{5000};
  constexpr std::chrono::milliseconds poll_interval{100};

  void
  print_usage(const char* argv0)
  {
    std::cout
        << "Usage: " << argv0
        << " [--host 127.0.0.1] [--port N] [--rpc tcp://127.0.0.1:1190] [--config "
        << llarp::GetDefaultConfigPath().string()
        << "] [--lokinet-bin path] [--pidfile path] [--user " << default_user << "] [--pwd "
        << default_pwd << "] [start|stop|status|run]\n";
  }

  bool
  has_required_privileges()
  {
#ifdef __linux__
    return ::geteuid() == 0;
#else
    return true;
#endif
  }

  bool
  allow_unprivileged_override()
  {
    if (const auto* raw = std::getenv("LOKINET_WEBSERVER_ALLOW_UNPRIVILEGED"))
    {
      const std::string value{raw};
      return value == "1" || value == "true" || value == "TRUE" || value == "yes"
          || value == "YES" || value == "on" || value == "ON";
    }
    return false;
  }

  void
  print_privilege_error(const char* argv0)
  {
#ifdef __linux__
    std::cerr
        << "lokinet-webserver must be started as root on Linux.\n"
        << "Reason: it manages ExitNode automation, including ip_forward and iptables NAT.\n"
        << "Use sudo to run it, for example:\n"
        << "  sudo " << argv0 << " --lokinet-bin ./build/daemon/lokinet run\n";
#else
    (void)argv0;
#endif
  }

  int
  run_server(
      const std::string& host,
      uint16_t port,
      const std::string& rpc_addr,
      const fs::path& ini_path,
      const fs::path& lokinet_bin,
      const fs::path& pidfile,
      const std::string& auth_user,
      const std::string& auth_password,
      bool write_pid,
      bool quiet)
  {
    lokinet::webserver::WebserverApp app{
        rpc_addr, ini_path, lokinet_bin, auth_user, auth_password};
    lokinet::webserver::LibuvHttpServer server{
        [&app](const lokinet::webserver::HttpRequest& req) { return app.route(req); }};

    if (const auto rc = server.bind_and_listen(host, port); rc != 0)
      return rc;

    if (write_pid
        && not lokinet::webserver::ProcessSupervisor::write_pidfile(
            pidfile, lokinet::webserver::ProcessSupervisor::current_process_id()))
      return 2;

    if (not quiet)
      std::cout << "lokinet-webserver listening on http://" << host << ":" << port << "\n";

    const int rc = server.run_loop();

    if (write_pid)
    {
      std::error_code ec;
      fs::remove(pidfile, ec);
    }

    return rc;
  }

  int
  start_daemon(
      const std::string& host,
      uint16_t port,
      const std::string& rpc_addr,
      const fs::path& ini_path,
      const fs::path& lokinet_bin,
      const fs::path& pidfile,
      const std::string& auth_user,
      const std::string& auth_password)
  {
    const auto self = lokinet::webserver::ProcessSupervisor::current_executable_path();
    if (self.empty())
    {
      std::cerr << "failed to resolve current executable path\n";
      return 1;
    }

    std::string error;
    auto child = lokinet::webserver::ProcessSupervisor::spawn(
        {
            self.string(),
            "--host",
            host,
            "--port",
            std::to_string(port),
            "--rpc",
            rpc_addr,
            "--config",
            ini_path.string(),
            "--lokinet-bin",
            lokinet_bin.string(),
            "--pidfile",
            pidfile.string(),
            "--user",
            auth_user,
            "--pwd",
            auth_password,
            "--write-pidfile",
            "--quiet",
            "run",
        },
        false,
        true,
        &error);
    if (not child)
    {
      std::cerr << "failed to start lokinet-webserver in background: " << error << "\n";
      return 1;
    }

    const auto deadline = std::chrono::steady_clock::now() + start_wait_timeout;
    while (std::chrono::steady_clock::now() < deadline)
    {
      if (auto maybe_pid = lokinet::webserver::ProcessSupervisor::read_pidfile(pidfile))
      {
        if (*maybe_pid == child->pid() && lokinet::webserver::ProcessSupervisor::is_process_alive(*maybe_pid))
        {
          std::cout << "lokinet-webserver started in background with pid " << *maybe_pid << "\n";
          return 0;
        }
      }

      if (not child->running())
      {
        const auto exit_code = child->wait(std::chrono::milliseconds(0));
        std::cerr << "lokinet-webserver exited before background startup completed";
        if (exit_code)
          std::cerr << " (code " << *exit_code << ")";
        std::cerr << "\n";
        return 1;
      }

      std::this_thread::sleep_for(poll_interval);
    }

    (void)child->terminate(true, &error);
    (void)child->wait(std::chrono::milliseconds(1000));
    std::cerr << "timed out waiting for lokinet-webserver to enter background mode\n";
    return 1;
  }

  int
  stop_daemon(const fs::path& pidfile)
  {
    const auto maybe_pid = lokinet::webserver::ProcessSupervisor::read_pidfile(pidfile);
    if (not maybe_pid)
    {
      if (fs::exists(pidfile))
      {
        std::error_code ec;
        fs::remove(pidfile, ec);
      }
      std::cout << "lokinet-webserver is not running\n";
      return 0;
    }

    const auto pid = *maybe_pid;
    if (not lokinet::webserver::ProcessSupervisor::is_process_alive(pid))
    {
      std::error_code ec;
      fs::remove(pidfile, ec);
      std::cout << "lokinet-webserver is not running\n";
      return 0;
    }

    if (not lokinet::webserver::ProcessSupervisor::process_matches(pid, "lokinet-webserver"))
    {
      std::cerr << "refusing to stop pid " << pid
                << ": pidfile does not look like lokinet-webserver\n";
      return 1;
    }

    std::string error;
    if (not lokinet::webserver::ProcessSupervisor::terminate_pid(pid, true, &error))
    {
      std::cerr << "failed to stop lokinet-webserver: " << error << "\n";
      return 1;
    }

    const auto deadline = std::chrono::steady_clock::now() + stop_wait_timeout;
    while (std::chrono::steady_clock::now() < deadline)
    {
      if (not lokinet::webserver::ProcessSupervisor::is_process_alive(pid))
      {
        std::error_code ec;
        fs::remove(pidfile, ec);
        std::cout << "lokinet-webserver stopped\n";
        return 0;
      }
      std::this_thread::sleep_for(poll_interval);
    }

    std::cerr << "timed out waiting for lokinet-webserver to stop\n";
    return 1;
  }

  int
  status_daemon(const fs::path& pidfile)
  {
    const auto maybe_pid = lokinet::webserver::ProcessSupervisor::read_pidfile(pidfile);
    if (not maybe_pid)
    {
      if (fs::exists(pidfile))
      {
        std::error_code ec;
        fs::remove(pidfile, ec);
      }
      std::cout << "lokinet-webserver is not running\n";
      return 1;
    }

    const auto pid = *maybe_pid;
    if (not lokinet::webserver::ProcessSupervisor::is_process_alive(pid))
    {
      std::error_code ec;
      fs::remove(pidfile, ec);
      std::cout << "lokinet-webserver is not running\n";
      return 1;
    }

    if (not lokinet::webserver::ProcessSupervisor::process_matches(pid, "lokinet-webserver"))
    {
      std::cerr << "pidfile points to pid " << pid
                << " but it does not look like lokinet-webserver\n";
      return 1;
    }

    std::cout << "lokinet-webserver is running with pid " << pid << "\n";
    std::cout << "pidfile: " << pidfile << "\n";
    return 0;
  }
}  // namespace

int
main(int argc, char* argv[])
{
  uint16_t port = default_port;
  std::string host = std::string{default_host};
  std::string rpc_addr = std::string{default_rpc};
  fs::path ini_path = llarp::GetDefaultConfigPath();
  fs::path lokinet_bin = "./build/daemon/lokinet";
  fs::path pidfile = lokinet::webserver::ProcessSupervisor::default_pidfile_path(
      "lokinet-webserver.pid");
  std::string auth_user = std::string{default_user};
  std::string auth_password = std::string{default_pwd};
  std::string command = "run";
  bool write_pid = false;
  bool quiet = false;

  for (int i = 1; i < argc; ++i)
  {
    std::string arg = argv[i];
    if (arg == "--port" && i + 1 < argc)
    {
      const int parsed = std::stoi(argv[++i]);
      if (parsed <= 0 || parsed > 65535)
      {
        std::cerr << "invalid port: " << parsed << "\n";
        return 1;
      }
      port = static_cast<uint16_t>(parsed);
    }
    else if (arg == "--host" && i + 1 < argc)
      host = argv[++i];
    else if (arg == "--rpc" && i + 1 < argc)
      rpc_addr = argv[++i];
    else if (arg == "--config" && i + 1 < argc)
      ini_path = argv[++i];
    else if (arg == "--lokinet-bin" && i + 1 < argc)
      lokinet_bin = argv[++i];
    else if (arg == "--pidfile" && i + 1 < argc)
      pidfile = argv[++i];
    else if (arg == "--user" && i + 1 < argc)
      auth_user = argv[++i];
    else if (arg == "--pwd" && i + 1 < argc)
      auth_password = argv[++i];
    else if (arg == "--write-pidfile")
      write_pid = true;
    else if (arg == "--quiet")
      quiet = true;
    else if (arg == "--help" || arg == "help")
    {
      print_usage(argv[0]);
      return 0;
    }
    else if (arg == "start" || arg == "stop" || arg == "status" || arg == "run")
      command = std::move(arg);
    else
    {
      std::cerr << "unknown argument: " << arg << "\n";
      print_usage(argv[0]);
      return 1;
    }
  }

  ini_path = fs::absolute(ini_path);
  lokinet_bin = fs::absolute(lokinet_bin);
  pidfile = fs::absolute(pidfile);

  if (command == "stop")
    return stop_daemon(pidfile);
  if (command == "status")
    return status_daemon(pidfile);

  if (not has_required_privileges() && not allow_unprivileged_override())
  {
    print_privilege_error(argv[0]);
    return 1;
  }

  std::string pid_message;
  std::optional<lokinet::webserver::ProcessId> existing_pid;
  switch (lokinet::webserver::ProcessSupervisor::inspect_pidfile(
      pidfile, "lokinet-webserver", pid_message, existing_pid))
  {
    case lokinet::webserver::PidfileStatus::clear:
      break;
    case lokinet::webserver::PidfileStatus::running:
    case lokinet::webserver::PidfileStatus::foreign:
    case lokinet::webserver::PidfileStatus::error:
      std::cerr << pid_message << "\n";
      return 1;
  }

  if (command == "start")
    return start_daemon(host, port, rpc_addr, ini_path, lokinet_bin, pidfile, auth_user, auth_password);

  return run_server(
      host,
      port,
      rpc_addr,
      ini_path,
      lokinet_bin,
      pidfile,
      auth_user,
      auth_password,
      write_pid,
      quiet);
}
