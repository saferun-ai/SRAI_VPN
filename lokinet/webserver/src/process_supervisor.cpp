#include "process_supervisor.hpp"

#include <llarp/constants/files.hpp>

#include <algorithm>
#include <array>
#include <cctype>
#include <cerrno>
#include <chrono>
#include <fstream>
#include <limits>
#include <string>
#include <thread>
#include <utility>
#include <vector>

#ifdef _WIN32
#  include <windows.h>
#else
#  include <csignal>
#  include <cstdlib>
#  include <cstring>
#  include <fcntl.h>
#  include <signal.h>
#  include <sys/types.h>
#  include <sys/wait.h>
#  include <unistd.h>
#endif

namespace lokinet::webserver
{
  namespace
  {
    constexpr std::chrono::milliseconds kWaitPollInterval{50};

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

#ifdef _WIN32
    std::wstring
    utf8_to_wide(std::string_view value)
    {
      if (value.empty())
        return {};

      const int needed =
          MultiByteToWideChar(CP_UTF8, 0, value.data(), static_cast<int>(value.size()), nullptr, 0);
      if (needed <= 0)
        return {};

      std::wstring wide(static_cast<size_t>(needed), L'\0');
      MultiByteToWideChar(
          CP_UTF8, 0, value.data(), static_cast<int>(value.size()), wide.data(), needed);
      return wide;
    }

    std::string
    wide_to_utf8(std::wstring_view value)
    {
      if (value.empty())
        return {};

      const int needed =
          WideCharToMultiByte(CP_UTF8, 0, value.data(), static_cast<int>(value.size()), nullptr, 0, nullptr, nullptr);
      if (needed <= 0)
        return {};

      std::string utf8(static_cast<size_t>(needed), '\0');
      WideCharToMultiByte(
          CP_UTF8,
          0,
          value.data(),
          static_cast<int>(value.size()),
          utf8.data(),
          needed,
          nullptr,
          nullptr);
      return utf8;
    }

    std::wstring
    quote_windows_arg(const std::wstring& arg)
    {
      if (arg.empty())
        return L"\"\"";

      if (arg.find_first_of(L" \t\n\v\"") == std::wstring::npos)
        return arg;

      std::wstring quoted;
      quoted.push_back(L'"');
      size_t backslashes = 0;

      for (const wchar_t ch : arg)
      {
        if (ch == L'\\')
        {
          ++backslashes;
          continue;
        }

        if (ch == L'"')
        {
          quoted.append(backslashes * 2 + 1, L'\\');
          quoted.push_back(L'"');
          backslashes = 0;
          continue;
        }

        quoted.append(backslashes, L'\\');
        backslashes = 0;
        quoted.push_back(ch);
      }

      quoted.append(backslashes * 2, L'\\');
      quoted.push_back(L'"');
      return quoted;
    }

    std::wstring
    build_command_line(const std::vector<std::string>& argv)
    {
      std::wstring command_line;
      for (size_t i = 0; i < argv.size(); ++i)
      {
        if (i)
          command_line.push_back(L' ');
        command_line += quote_windows_arg(utf8_to_wide(argv[i]));
      }
      return command_line;
    }

    std::string
    query_process_image_name(ProcessId pid)
    {
      HANDLE process =
          OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, FALSE, static_cast<DWORD>(pid));
      if (process == nullptr)
        return {};

      std::wstring path(32768, L'\0');
      DWORD size = static_cast<DWORD>(path.size());
      if (!QueryFullProcessImageNameW(process, 0, path.data(), &size))
      {
        CloseHandle(process);
        return {};
      }
      CloseHandle(process);

      path.resize(size);
      const auto pos = path.find_last_of(L"\\/");
      return lower_copy(wide_to_utf8(pos == std::wstring::npos ? path : path.substr(pos + 1)));
    }

    HANDLE g_job_handle = nullptr;
#else
    int
    decode_wait_status(int status)
    {
      if (WIFEXITED(status))
        return WEXITSTATUS(status);
      if (WIFSIGNALED(status))
        return 128 + WTERMSIG(status);
      return -1;
    }
#endif
  }  // namespace

  ProcessSupervisor::~ProcessSupervisor()
  {
    clear();
  }

  ProcessSupervisor::ProcessSupervisor(ProcessSupervisor&& other) noexcept
  {
    *this = std::move(other);
  }

  ProcessSupervisor&
  ProcessSupervisor::operator=(ProcessSupervisor&& other) noexcept
  {
    if (this == &other)
      return *this;

    clear();
    m_pid = other.m_pid;
    m_exit_code = other.m_exit_code;
#ifdef _WIN32
    m_process = other.m_process;
    m_output = other.m_output;
    other.m_process = nullptr;
    other.m_output = nullptr;
#else
    m_output_fd = other.m_output_fd;
    other.m_output_fd = -1;
#endif
    other.m_pid = 0;
    other.m_exit_code.reset();
    return *this;
  }

  fs::path
  ProcessSupervisor::default_pidfile_path(std::string_view filename)
  {
    return llarp::GetDefaultDataDir() / std::string{filename};
  }

  fs::path
  ProcessSupervisor::current_executable_path()
  {
#ifdef _WIN32
    std::wstring path(32768, L'\0');
    const DWORD size = GetModuleFileNameW(nullptr, path.data(), static_cast<DWORD>(path.size()));
    path.resize(size);
    return fs::path{path};
#else
    std::array<char, 4096> buf{};
    const auto len = ::readlink("/proc/self/exe", buf.data(), buf.size() - 1);
    if (len <= 0)
      return {};
    buf[static_cast<size_t>(len)] = '\0';
    return fs::path{buf.data()};
#endif
  }

  ProcessId
  ProcessSupervisor::current_process_id()
  {
#ifdef _WIN32
    return static_cast<ProcessId>(GetCurrentProcessId());
#else
    return static_cast<ProcessId>(::getpid());
#endif
  }

  bool
  ProcessSupervisor::ensure_pidfile_parent(const fs::path& pidfile)
  {
    try
    {
      if (const auto parent = pidfile.parent_path(); not parent.empty())
        fs::create_directories(parent);
      return true;
    }
    catch (...)
    {
      return false;
    }
  }

  std::optional<ProcessId>
  ProcessSupervisor::read_pidfile(const fs::path& pidfile)
  {
    std::ifstream in{pidfile};
    if (not in.is_open())
      return std::nullopt;

    unsigned long long pid = 0;
    in >> pid;
    if (not in || pid == 0)
      return std::nullopt;
    return static_cast<ProcessId>(pid);
  }

  bool
  ProcessSupervisor::write_pidfile(const fs::path& pidfile, ProcessId pid)
  {
    if (not ensure_pidfile_parent(pidfile))
      return false;

    try
    {
      std::ofstream out{pidfile, std::ios::trunc};
      if (not out.is_open())
        return false;
      out << pid << "\n";
      return static_cast<bool>(out);
    }
    catch (...)
    {
      return false;
    }
  }

  PidfileStatus
  ProcessSupervisor::inspect_pidfile(
      const fs::path& pidfile,
      std::string_view expected_process_name,
      std::string& message,
      std::optional<ProcessId>& pid)
  {
    pid = std::nullopt;

    if (not fs::exists(pidfile))
      return PidfileStatus::clear;

    pid = read_pidfile(pidfile);
    if (not pid)
    {
      message = "pidfile exists but could not be parsed";
      return PidfileStatus::error;
    }

    if (not is_process_alive(*pid))
    {
      std::error_code ec;
      fs::remove(pidfile, ec);
      pid = std::nullopt;
      return PidfileStatus::clear;
    }

    if (not process_matches(*pid, expected_process_name))
    {
      message = "pidfile points to a live process that does not look like "
          + std::string{expected_process_name};
      return PidfileStatus::foreign;
    }

    message = std::string{expected_process_name} + " already running with pid "
        + std::to_string(*pid);
    return PidfileStatus::running;
  }

  bool
  ProcessSupervisor::is_process_alive(ProcessId pid)
  {
    if (pid == 0)
      return false;

#ifdef _WIN32
    HANDLE process =
        OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION | SYNCHRONIZE, FALSE, static_cast<DWORD>(pid));
    if (process == nullptr)
      return GetLastError() == ERROR_ACCESS_DENIED;

    DWORD code = 0;
    const bool alive = GetExitCodeProcess(process, &code) && code == STILL_ACTIVE;
    CloseHandle(process);
    return alive;
#else
    if (::kill(static_cast<pid_t>(pid), 0) == 0)
      return true;
    return errno == EPERM;
#endif
  }

  bool
  ProcessSupervisor::process_matches(ProcessId pid, std::string_view expected_process_name)
  {
    if (pid == 0)
      return false;

    const auto expected = lower_copy(std::string{expected_process_name});

#ifdef _WIN32
    const auto image = query_process_image_name(pid);
    return not image.empty() && image.find(expected) != std::string::npos;
#else
    std::ifstream in{
        fs::path{"/proc"} / std::to_string(static_cast<unsigned long long>(pid)) / "cmdline",
        std::ios::binary};
    if (not in.is_open())
      return false;

    std::string cmdline;
    std::getline(in, cmdline, '\0');
    return lower_copy(cmdline).find(expected) != std::string::npos;
#endif
  }

  bool
  ProcessSupervisor::terminate_pid(
      ProcessId pid, bool include_process_group, std::string* error)
  {
    if (pid == 0)
    {
      if (error)
        *error = "invalid pid";
      return false;
    }

#ifdef _WIN32
    HANDLE process = OpenProcess(
        PROCESS_TERMINATE | PROCESS_QUERY_LIMITED_INFORMATION | SYNCHRONIZE,
        FALSE,
        static_cast<DWORD>(pid));
    if (process == nullptr)
    {
      if (error)
        *error = "failed to open process for termination";
      return false;
    }

    const bool ok = TerminateProcess(process, 1) != 0;
    if (not ok && error)
      *error = "TerminateProcess failed";

    CloseHandle(process);
    return ok;
#else
    if (include_process_group && ::kill(-static_cast<pid_t>(pid), SIGTERM) == 0)
      return true;

    if (::kill(static_cast<pid_t>(pid), SIGTERM) == 0)
      return true;

    if (error)
      *error = std::strerror(errno);
    return false;
#endif
  }

  bool
  ProcessSupervisor::enable_child_cleanup_for_current_process(std::string* error)
  {
#ifdef _WIN32
    if (g_job_handle != nullptr)
      return true;

    BOOL in_job = FALSE;
    if (IsProcessInJob(GetCurrentProcess(), nullptr, &in_job) && in_job)
      return true;

    HANDLE job = CreateJobObjectW(nullptr, nullptr);
    if (job == nullptr)
    {
      if (error)
        *error = "CreateJobObjectW failed";
      return false;
    }

    JOBOBJECT_EXTENDED_LIMIT_INFORMATION info{};
    info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
    if (!SetInformationJobObject(
            job, JobObjectExtendedLimitInformation, &info, sizeof(info)))
    {
      if (error)
        *error = "SetInformationJobObject failed";
      CloseHandle(job);
      return false;
    }

    if (!AssignProcessToJobObject(job, GetCurrentProcess()))
    {
      if (error)
        *error = "AssignProcessToJobObject failed";
      CloseHandle(job);
      return false;
    }

    g_job_handle = job;
    return true;
#else
    (void)error;
    return true;
#endif
  }

  std::optional<ProcessSupervisor>
  ProcessSupervisor::spawn(
      const std::vector<std::string>& argv,
      bool capture_output,
      bool detached,
      std::string* error)
  {
    if (argv.empty())
    {
      if (error)
        *error = "no process arguments provided";
      return std::nullopt;
    }

    ProcessSupervisor proc;

#ifdef _WIN32
    SECURITY_ATTRIBUTES sa{};
    sa.nLength = sizeof(sa);
    sa.bInheritHandle = TRUE;

    HANDLE read_pipe = nullptr;
    HANDLE write_pipe = nullptr;
    if (capture_output)
    {
      if (!CreatePipe(&read_pipe, &write_pipe, &sa, 0))
      {
        if (error)
          *error = "CreatePipe failed";
        return std::nullopt;
      }
      SetHandleInformation(read_pipe, HANDLE_FLAG_INHERIT, 0);
    }

    HANDLE nul = nullptr;
    STARTUPINFOW si{};
    si.cb = sizeof(si);
    if (capture_output || detached)
    {
      nul = CreateFileW(
          L"NUL",
          GENERIC_READ | GENERIC_WRITE,
          FILE_SHARE_READ | FILE_SHARE_WRITE,
          nullptr,
          OPEN_EXISTING,
          FILE_ATTRIBUTE_NORMAL,
          nullptr);
      if (nul == INVALID_HANDLE_VALUE)
        nul = nullptr;

      si.dwFlags |= STARTF_USESTDHANDLES;
      si.hStdInput = nul != nullptr ? nul : GetStdHandle(STD_INPUT_HANDLE);
      if (capture_output)
      {
        si.hStdOutput = write_pipe;
        si.hStdError = write_pipe;
      }
      else
      {
        si.hStdOutput = nul;
        si.hStdError = nul;
      }
    }

    PROCESS_INFORMATION pi{};
    auto app = utf8_to_wide(argv[0]);
    auto cmd = build_command_line(argv);
    DWORD flags = CREATE_UNICODE_ENVIRONMENT;
    if (detached)
      flags |= DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP;

    const BOOL ok = CreateProcessW(
        app.empty() ? nullptr : app.c_str(),
        cmd.empty() ? nullptr : cmd.data(),
        nullptr,
        nullptr,
        capture_output || detached,
        flags,
        nullptr,
        nullptr,
        &si,
        &pi);

    if (nul != nullptr)
      CloseHandle(nul);
    if (write_pipe != nullptr)
      CloseHandle(write_pipe);

    if (!ok)
    {
      if (read_pipe != nullptr)
        CloseHandle(read_pipe);
      if (error)
        *error = "CreateProcessW failed";
      return std::nullopt;
    }

    CloseHandle(pi.hThread);
    proc.m_pid = static_cast<ProcessId>(pi.dwProcessId);
    proc.m_process = pi.hProcess;
    proc.m_output = read_pipe;
    return proc;
#else
    int pipefd[2]{-1, -1};
    if (capture_output && ::pipe(pipefd) != 0)
    {
      if (error)
        *error = std::strerror(errno);
      return std::nullopt;
    }

    const pid_t pid = ::fork();
    if (pid < 0)
    {
      if (capture_output)
      {
        ::close(pipefd[0]);
        ::close(pipefd[1]);
      }
      if (error)
        *error = std::strerror(errno);
      return std::nullopt;
    }

    if (pid == 0)
    {
      if (detached && ::setsid() < 0)
        std::_Exit(1);

      if (capture_output)
      {
        ::dup2(pipefd[1], STDOUT_FILENO);
        ::dup2(pipefd[1], STDERR_FILENO);
        ::close(pipefd[0]);
        ::close(pipefd[1]);
      }
      else if (detached)
      {
        const int nul = ::open("/dev/null", O_RDWR);
        if (nul >= 0)
        {
          (void)::dup2(nul, STDIN_FILENO);
          (void)::dup2(nul, STDOUT_FILENO);
          (void)::dup2(nul, STDERR_FILENO);
          if (nul > STDERR_FILENO)
            ::close(nul);
        }
      }

      std::vector<char*> exec_argv;
      exec_argv.reserve(argv.size() + 1);
      for (const auto& arg : argv)
        exec_argv.push_back(const_cast<char*>(arg.c_str()));
      exec_argv.push_back(nullptr);

      ::execv(exec_argv.front(), exec_argv.data());
      std::_Exit(127);
    }

    if (capture_output)
    {
      ::close(pipefd[1]);
      proc.m_output_fd = pipefd[0];
    }

    proc.m_pid = static_cast<ProcessId>(pid);
    return proc;
#endif
  }

  bool
  ProcessSupervisor::valid() const
  {
    return m_pid != 0;
  }

  ProcessId
  ProcessSupervisor::pid() const
  {
    return m_pid;
  }

  bool
  ProcessSupervisor::running()
  {
    if (not valid())
      return false;
    if (m_exit_code)
      return false;

#ifdef _WIN32
    if (m_process == nullptr)
      return false;

    DWORD code = 0;
    if (!GetExitCodeProcess(static_cast<HANDLE>(m_process), &code))
    {
      m_exit_code = -1;
      CloseHandle(static_cast<HANDLE>(m_process));
      m_process = nullptr;
      return false;
    }

    if (code == STILL_ACTIVE)
      return true;

    m_exit_code = static_cast<int>(code);
    CloseHandle(static_cast<HANDLE>(m_process));
    m_process = nullptr;
    return false;
#else
    int status = 0;
    const auto r = ::waitpid(static_cast<pid_t>(m_pid), &status, WNOHANG);
    if (r == 0)
      return true;
    if (r == static_cast<pid_t>(m_pid))
    {
      m_exit_code = decode_wait_status(status);
      return false;
    }

    m_exit_code = -1;
    return false;
#endif
  }

  std::optional<int>
  ProcessSupervisor::wait(std::chrono::milliseconds timeout)
  {
    if (m_exit_code)
      return m_exit_code;
    if (not valid())
      return std::nullopt;

#ifdef _WIN32
    if (m_process == nullptr)
      return m_exit_code;

    const DWORD wait_ms = timeout.count() < 0
        ? INFINITE
        : static_cast<DWORD>(
              std::min<int64_t>(timeout.count(), std::numeric_limits<DWORD>::max()));
    const DWORD result = WaitForSingleObject(static_cast<HANDLE>(m_process), wait_ms);
    if (result != WAIT_OBJECT_0)
      return std::nullopt;

    DWORD code = 0;
    if (!GetExitCodeProcess(static_cast<HANDLE>(m_process), &code))
      code = 1;
    m_exit_code = static_cast<int>(code);
    CloseHandle(static_cast<HANDLE>(m_process));
    m_process = nullptr;
    return m_exit_code;
#else
    const auto start = std::chrono::steady_clock::now();
    while (true)
    {
      int status = 0;
      const auto r = ::waitpid(static_cast<pid_t>(m_pid), &status, WNOHANG);
      if (r == static_cast<pid_t>(m_pid))
      {
        m_exit_code = decode_wait_status(status);
        return m_exit_code;
      }
      if (r < 0)
      {
        m_exit_code = -1;
        return m_exit_code;
      }

      if (std::chrono::steady_clock::now() - start >= timeout)
        return std::nullopt;
      std::this_thread::sleep_for(kWaitPollInterval);
    }
#endif
  }

  bool
  ProcessSupervisor::terminate(bool include_process_group, std::string* error)
  {
    if (not valid())
    {
      if (error)
        *error = "process is not running";
      return false;
    }
    return terminate_pid(m_pid, include_process_group, error);
  }

  bool
  ProcessSupervisor::read_output_char(char& c)
  {
#ifdef _WIN32
    if (m_output == nullptr)
      return false;

    DWORD read = 0;
    return ReadFile(static_cast<HANDLE>(m_output), &c, 1, &read, nullptr) != 0 && read == 1;
#else
    if (m_output_fd < 0)
      return false;
    return ::read(m_output_fd, &c, 1) == 1;
#endif
  }

  void
  ProcessSupervisor::close_output()
  {
#ifdef _WIN32
    if (m_output != nullptr)
    {
      CloseHandle(static_cast<HANDLE>(m_output));
      m_output = nullptr;
    }
#else
    if (m_output_fd >= 0)
    {
      ::close(m_output_fd);
      m_output_fd = -1;
    }
#endif
  }

  void
  ProcessSupervisor::clear()
  {
    close_output();

#ifdef _WIN32
    if (m_process != nullptr)
    {
      CloseHandle(static_cast<HANDLE>(m_process));
      m_process = nullptr;
    }
#endif

    m_pid = 0;
    m_exit_code.reset();
  }
}  // namespace lokinet::webserver
