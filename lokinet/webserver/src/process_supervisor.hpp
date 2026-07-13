#pragma once

#include <chrono>
#include <cstdint>
#include <filesystem>
#include <optional>
#include <string>
#include <string_view>
#include <vector>

namespace lokinet::webserver
{
  using ProcessId = uint64_t;

  enum class PidfileStatus
  {
    clear,
    running,
    foreign,
    error,
  };

  class ProcessSupervisor
  {
   public:
    ProcessSupervisor() = default;
    ~ProcessSupervisor();

    ProcessSupervisor(ProcessSupervisor&& other) noexcept;
    ProcessSupervisor& operator=(ProcessSupervisor&& other) noexcept;

    ProcessSupervisor(const ProcessSupervisor&) = delete;
    ProcessSupervisor& operator=(const ProcessSupervisor&) = delete;

    static std::filesystem::path default_pidfile_path(std::string_view filename);
    static std::filesystem::path current_executable_path();
    static ProcessId current_process_id();

    static std::optional<ProcessId> read_pidfile(const std::filesystem::path& pidfile);
    static bool write_pidfile(const std::filesystem::path& pidfile, ProcessId pid);
    static PidfileStatus inspect_pidfile(
        const std::filesystem::path& pidfile,
        std::string_view expected_process_name,
        std::string& message,
        std::optional<ProcessId>& pid);
    static bool is_process_alive(ProcessId pid);
    static bool process_matches(ProcessId pid, std::string_view expected_process_name);
    static bool terminate_pid(
        ProcessId pid, bool include_process_group, std::string* error = nullptr);
    static bool enable_child_cleanup_for_current_process(std::string* error = nullptr);

    static std::optional<ProcessSupervisor> spawn(
        const std::vector<std::string>& argv,
        bool capture_output,
        bool detached,
        std::string* error = nullptr);

    bool valid() const;
    ProcessId pid() const;
    bool running();
    std::optional<int> wait(std::chrono::milliseconds timeout);
    bool terminate(bool include_process_group, std::string* error = nullptr);
    bool read_output_char(char& c);
    void close_output();
    void clear();

   private:
    static bool ensure_pidfile_parent(const std::filesystem::path& pidfile);

    ProcessId m_pid = 0;
    std::optional<int> m_exit_code;

#ifdef _WIN32
    void* m_process = nullptr;
    void* m_output = nullptr;
#else
    int m_output_fd = -1;
#endif
  };
}  // namespace lokinet::webserver
