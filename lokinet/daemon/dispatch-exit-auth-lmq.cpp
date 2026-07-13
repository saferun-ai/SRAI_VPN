#include <atomic>
#include <array>
#include <chrono>
#include <csignal>
#include <cstdlib>
#include <future>
#include <iomanip>
#include <iostream>
#include <optional>
#include <sstream>
#include <string>
#include <thread>

#include <cpr/cpr.h>
#include <cxxopts.hpp>
#include <fmt/core.h>
#include <nlohmann/json.hpp>
#include <openssl/hmac.h>
#include <openssl/sha.h>
#include <oxenmq/oxenmq.h>

namespace
{
  std::atomic<bool> g_Running = true;

  void
  HandleSignal(int)
  {
    g_Running = false;
  }

  struct Config
  {
    std::string listen = "tcp://127.0.0.1:5555";
    std::string method = "llarp.auth";
    std::string dispatchControl = "http://127.0.0.1:4000";
    std::string sharedSecret;
    int timeoutMs = 3000;
    bool verbose = false;
  };

  struct Decision
  {
    std::string code = "REJECT";
    std::string reason = "auth backend unavailable";
  };

  std::pair<std::string, std::string>
  SplitMethod(std::string_view method)
  {
    const auto pos = method.find('.');
    if (pos == std::string_view::npos or pos == 0 or pos == method.size() - 1)
      throw std::invalid_argument{"method must be category.command"};
    return {std::string{method.substr(0, pos)}, std::string{method.substr(pos + 1)}};
  }

  std::string
  MakeAuthUrl(std::string_view base)
  {
    std::string url{base};
    while (!url.empty() && url.back() == '/')
      url.pop_back();
    return url + "/internal/auth/verify-token";
  }

  std::string
  ToHex(const unsigned char* data, size_t len)
  {
    std::ostringstream stream;
    stream << std::hex << std::setfill('0');
    for (size_t i = 0; i < len; ++i)
      stream << std::setw(2) << static_cast<int>(data[i]);
    return stream.str();
  }

  std::string
  Sha256Hex(std::string_view value)
  {
    std::array<unsigned char, SHA256_DIGEST_LENGTH> hash{};
    SHA256(
        reinterpret_cast<const unsigned char*>(value.data()),
        value.size(),
        hash.data());
    return ToHex(hash.data(), hash.size());
  }

  std::string
  HmacSha256Hex(std::string_view secret, std::string_view value)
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
    return ToHex(digest.data(), len);
  }

  std::string
  MakeSignaturePayload(
      std::string_view method,
      std::string_view path,
      std::string_view timestamp,
      std::string_view bodySha256)
  {
    return fmt::format(
        "{}\n{}\n{}\n{}",
        method,
        path,
        timestamp,
        bodySha256);
  }

  cpr::Header
  MakeInternalAuthHeaders(
      std::string_view method,
      std::string_view path,
      std::string_view body,
      std::string_view secret)
  {
    cpr::Header headers{};
    if (secret.empty())
      return headers;

    const auto now = std::chrono::time_point_cast<std::chrono::milliseconds>(
                         std::chrono::system_clock::now())
                         .time_since_epoch()
                         .count();
    const auto timestamp = std::to_string(now);
    const auto bodySha256 = Sha256Hex(body);
    const auto signature =
        HmacSha256Hex(secret, MakeSignaturePayload(method, path, timestamp, bodySha256));
    headers.emplace("x-dispatch-timestamp", timestamp);
    headers.emplace("x-dispatch-content-sha256", bodySha256);
    headers.emplace("x-dispatch-signature", signature);
    return headers;
  }

  Decision
  Reject(std::string reason)
  {
    return {"REJECT", std::move(reason)};
  }

  Decision
  DecisionFromHttp(const Config& config, std::string_view token)
  {
    nlohmann::json payload{{"token", token}};
    const auto requestBody = payload.dump();
    auto headers = cpr::Header{{"content-type", "application/json"}};
    const auto authHeaders =
        MakeInternalAuthHeaders(
            "POST", "/internal/auth/verify-token", requestBody, config.sharedSecret);
    headers.insert(authHeaders.begin(), authHeaders.end());
    const auto response = cpr::Post(
        cpr::Url{MakeAuthUrl(config.dispatchControl)},
        std::move(headers),
        cpr::Body{requestBody},
        cpr::Timeout{config.timeoutMs});

    if (response.error)
      return Reject("dispatch_control request failed: " + response.error.message);
    if (response.status_code != 200)
      return Reject(
          fmt::format("dispatch_control returned {}", response.status_code));

    nlohmann::json responseBody;
    try
    {
      responseBody = nlohmann::json::parse(response.text);
    }
    catch (const std::exception& ex)
    {
      return Reject("dispatch_control returned invalid JSON: " + std::string{ex.what()});
    }

    const auto decisionItr = responseBody.find("decision");
    if (decisionItr == responseBody.end() || !decisionItr->is_object())
      return Reject("dispatch_control response missing decision");

    const auto& decision = *decisionItr;
    const auto codeItr = decision.find("code");
    const auto reasonItr = decision.find("reason");
    if (codeItr == decision.end() || !codeItr->is_string())
      return Reject("dispatch_control response missing decision.code");
    std::string code = codeItr->get<std::string>();
    std::string reason =
        reasonItr != decision.end() && reasonItr->is_string() ? reasonItr->get<std::string>()
                                                              : std::string{"no reason"};

    if (code != "OKAY" && code != "REJECT" && code != "PAYME" && code != "LIMITED")
      return Reject("dispatch_control returned invalid auth code");

    return {std::move(code), std::move(reason)};
  }

  Config
  ParseArgs(int argc, char* argv[])
  {
    Config config;
    if (const char* raw = std::getenv("DISPATCH_CONTROL_URL"))
      config.dispatchControl = raw;
    else if (const char* legacy = std::getenv("DISPATCH_API_URL"))
      config.dispatchControl = legacy;
    if (const char* raw = std::getenv("DISPATCH_INTERNAL_SHARED_SECRET"))
      config.sharedSecret = raw;
    cxxopts::Options opts("dispatch-exit-auth-lmq", "Dispatch ExitNode LMQ auth bridge");
    opts.add_options()("h,help", "show help")(
        "v,verbose", "verbose logging", cxxopts::value<bool>()->default_value("false"))(
        "listen", "oxenmq bind address", cxxopts::value<std::string>())(
        "method", "oxenmq method, category.command", cxxopts::value<std::string>())(
        "dispatch-control", "dispatch_control base URL", cxxopts::value<std::string>())(
        "dispatch-api", "legacy alias for dispatch_control base URL", cxxopts::value<std::string>())(
        "shared-secret", "shared secret for internal HTTP auth", cxxopts::value<std::string>())(
        "timeout", "HTTP timeout in ms", cxxopts::value<int>());

    const auto result = opts.parse(argc, argv);
    if (result.count("help"))
    {
      std::cout << opts.help() << std::endl;
      std::exit(0);
    }

    if (result.count("listen"))
      config.listen = result["listen"].as<std::string>();
    if (result.count("method"))
      config.method = result["method"].as<std::string>();
    if (result.count("dispatch-control"))
      config.dispatchControl = result["dispatch-control"].as<std::string>();
    else if (result.count("dispatch-api"))
      config.dispatchControl = result["dispatch-api"].as<std::string>();
    if (result.count("shared-secret"))
      config.sharedSecret = result["shared-secret"].as<std::string>();
    if (result.count("timeout"))
      config.timeoutMs = result["timeout"].as<int>();
    config.verbose = result["verbose"].as<bool>();

    if (config.timeoutMs <= 0)
      throw std::invalid_argument{"timeout must be positive"};
    SplitMethod(config.method);
    return config;
  }
}  // namespace

int
main(int argc, char* argv[])
{
  const auto config = ParseArgs(argc, argv);
  std::signal(SIGINT, HandleSignal);
  std::signal(SIGTERM, HandleSignal);

  oxenmq::OxenMQ omq{
      [](oxenmq::LogLevel lvl, const char* file, int line, std::string msg) {
        std::cout << lvl << " [" << file << ":" << line << "] " << msg << std::endl;
      },
      config.verbose ? oxenmq::LogLevel::debug : oxenmq::LogLevel::warn};

  const auto [category, command] = SplitMethod(config.method);
  omq.add_category(category, oxenmq::AuthLevel::none)
      .add_request_command(command, [config](oxenmq::Message& msg) {
        if (msg.data.size() < 2)
        {
          msg.send_reply("REJECT", "expected metainfo and token payload");
          return;
        }

        const std::string_view token = msg.data[1];
        const auto decision = DecisionFromHttp(config, token);
        if (config.verbose)
        {
          std::cout << "[exit_auth_lmq] remote=" << msg.remote << " code=" << decision.code
                    << " reason=" << decision.reason << std::endl;
        }
        msg.send_reply(decision.code, decision.reason);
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
    std::cerr << "failed to bind auth LMQ listener on " << config.listen << std::endl;
    return 1;
  }

  std::cout << "[exit_auth_lmq] listening on " << config.listen << " method=" << config.method
            << " dispatch_control=" << config.dispatchControl << std::endl;

  while (g_Running)
    std::this_thread::sleep_for(std::chrono::milliseconds{200});

  std::cout << "[exit_auth_lmq] shutting down" << std::endl;
  return 0;
}
