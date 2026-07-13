#pragma once

#include "http_types.hpp"

#include <functional>
#include <optional>
#include <string>

#include <uv.h>

namespace lokinet::webserver
{
  class LibuvHttpServer
  {
   public:
    using Handler = std::function<HttpResponse(const HttpRequest&)>;

    explicit LibuvHttpServer(Handler handler);
    ~LibuvHttpServer();

    int bind_and_listen(const std::string& host, uint16_t port);
    int run_loop();
    int run(const std::string& host, uint16_t port);

   private:
    struct Client;

    static void on_new_connection(uv_stream_t* server, int status);
    static void alloc_cb(uv_handle_t* handle, size_t suggested_size, uv_buf_t* buf);
    static void read_cb(uv_stream_t* stream, ssize_t nread, const uv_buf_t* buf);
    static void write_cb(uv_write_t* req, int status);
    static void close_cb(uv_handle_t* handle);

    static std::optional<HttpRequest> parse_request(const std::string& raw);
    static std::string status_text(int code);
    static std::string build_response(const HttpResponse& res);

    void handle_client_data(Client* client);

    uv_loop_t m_loop{};
    uv_tcp_t m_server{};
    Handler m_handler;
  };

}  // namespace lokinet::webserver
