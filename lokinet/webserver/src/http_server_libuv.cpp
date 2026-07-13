#include "http_server_libuv.hpp"

#include <fmt/core.h>

#include <algorithm>
#include <cctype>
#include <sstream>

namespace lokinet::webserver
{
  struct LibuvHttpServer::Client
  {
    uv_tcp_t tcp{};
    LibuvHttpServer* server = nullptr;
    std::string buffer;
  };

  struct WriteReq
  {
    uv_write_t req{};
    std::string data;
  };

  LibuvHttpServer::LibuvHttpServer(Handler handler) : m_handler{std::move(handler)}
  {
    uv_loop_init(&m_loop);
    uv_tcp_init(&m_loop, &m_server);
    m_server.data = this;
  }

  LibuvHttpServer::~LibuvHttpServer()
  {
    uv_loop_close(&m_loop);
  }

  int
  LibuvHttpServer::bind_and_listen(const std::string& host, uint16_t port)
  {
    sockaddr_in addr{};
    if (uv_ip4_addr(host.c_str(), port, &addr) != 0)
      return 1;

    if (uv_tcp_bind(&m_server, reinterpret_cast<const sockaddr*>(&addr), 0) != 0)
      return 1;

    if (uv_listen(reinterpret_cast<uv_stream_t*>(&m_server), 128, on_new_connection) != 0)
      return 1;

    return 0;
  }

  int
  LibuvHttpServer::run_loop()
  {
    return uv_run(&m_loop, UV_RUN_DEFAULT);
  }

  int
  LibuvHttpServer::run(const std::string& host, uint16_t port)
  {
    if (const auto rc = bind_and_listen(host, port); rc != 0)
      return rc;
    return run_loop();
  }

  void
  LibuvHttpServer::on_new_connection(uv_stream_t* server, int status)
  {
    if (status < 0)
      return;

    auto* self = static_cast<LibuvHttpServer*>(server->data);
    auto* client = new Client{};
    client->server = self;
    uv_tcp_init(&self->m_loop, &client->tcp);
    client->tcp.data = client;

    if (uv_accept(server, reinterpret_cast<uv_stream_t*>(&client->tcp)) == 0)
      uv_read_start(reinterpret_cast<uv_stream_t*>(&client->tcp), alloc_cb, read_cb);
    else
      uv_close(reinterpret_cast<uv_handle_t*>(&client->tcp), close_cb);
  }

  void
  LibuvHttpServer::alloc_cb(uv_handle_t*, size_t suggested_size, uv_buf_t* buf)
  {
    char* base = new char[suggested_size];
    *buf = uv_buf_init(base, static_cast<unsigned int>(suggested_size));
  }

  void
  LibuvHttpServer::read_cb(uv_stream_t* stream, ssize_t nread, const uv_buf_t* buf)
  {
    auto* client = static_cast<Client*>(stream->data);

    if (nread <= 0)
    {
      delete[] buf->base;
      uv_close(reinterpret_cast<uv_handle_t*>(stream), close_cb);
      return;
    }

    client->buffer.append(buf->base, buf->base + nread);
    delete[] buf->base;

    client->server->handle_client_data(client);
  }

  void
  LibuvHttpServer::handle_client_data(Client* client)
  {
    const auto header_pos = client->buffer.find("\r\n\r\n");
    if (header_pos == std::string::npos)
      return;

    size_t content_length = 0;
    const auto header_block = client->buffer.substr(0, header_pos);
    auto header_block_lower = header_block;
    std::transform(
        header_block_lower.begin(),
        header_block_lower.end(),
        header_block_lower.begin(),
        [](unsigned char c) { return static_cast<char>(std::tolower(c)); });

    constexpr std::string_view content_length_header = "content-length:";
    const auto cl_pos = header_block_lower.find(content_length_header);
    if (cl_pos != std::string::npos)
    {
      const auto line_end = header_block.find("\r\n", cl_pos);
      auto val = header_block.substr(
          cl_pos + content_length_header.size(),
          line_end == std::string::npos ? std::string::npos
                                        : line_end - (cl_pos + content_length_header.size()));
      while (not val.empty()
             && std::isspace(static_cast<unsigned char>(val.front())))
        val.erase(val.begin());
      content_length = static_cast<size_t>(std::stoul(val));
    }

    const size_t required = header_pos + 4 + content_length;
    if (client->buffer.size() < required)
      return;

    const std::string raw = client->buffer.substr(0, required);
    client->buffer.erase(0, required);

    HttpResponse response;
    if (auto req = parse_request(raw))
      response = m_handler(*req);
    else
      response = HttpResponse{400, "application/json", R"({"error":"bad request"})"};

    auto* wr = new WriteReq{};
    wr->data = build_response(response);
    uv_buf_t out = uv_buf_init(wr->data.data(), static_cast<unsigned int>(wr->data.size()));
    wr->req.data = wr;

    uv_write(&wr->req, reinterpret_cast<uv_stream_t*>(&client->tcp), &out, 1, write_cb);
    uv_read_stop(reinterpret_cast<uv_stream_t*>(&client->tcp));
  }

  void
  LibuvHttpServer::write_cb(uv_write_t* req, int)
  {
    auto* wr = static_cast<WriteReq*>(req->data);
    auto* stream = req->handle;
    delete wr;
    uv_close(reinterpret_cast<uv_handle_t*>(stream), close_cb);
  }

  void
  LibuvHttpServer::close_cb(uv_handle_t* handle)
  {
    auto* client = static_cast<Client*>(handle->data);
    delete client;
  }

  std::optional<HttpRequest>
  LibuvHttpServer::parse_request(const std::string& raw)
  {
    const auto headers_end = raw.find("\r\n\r\n");
    if (headers_end == std::string::npos)
      return std::nullopt;

    HttpRequest req;
    std::string head = raw.substr(0, headers_end);
    req.body = raw.substr(headers_end + 4);

    std::istringstream hs{head};
    std::string line;
    if (not std::getline(hs, line))
      return std::nullopt;
    if (not line.empty() && line.back() == '\r')
      line.pop_back();

    {
      std::istringstream rl{line};
      std::string version;
      rl >> req.method >> req.target >> version;
      if (req.method.empty() || req.target.empty())
        return std::nullopt;
    }

    const auto q = req.target.find('?');
    req.path = req.target.substr(0, q);

    while (std::getline(hs, line))
    {
      if (not line.empty() && line.back() == '\r')
        line.pop_back();
      const auto pos = line.find(':');
      if (pos == std::string::npos)
        continue;
      std::string k = line.substr(0, pos);
      std::string v = line.substr(pos + 1);
      while (not v.empty() && v.front() == ' ')
        v.erase(v.begin());
      req.headers.emplace(std::move(k), std::move(v));
    }

    return req;
  }

  std::string
  LibuvHttpServer::status_text(int code)
  {
    switch (code)
    {
      case 200:
        return "OK";
      case 201:
        return "Created";
      case 400:
        return "Bad Request";
      case 401:
        return "Unauthorized";
      case 404:
        return "Not Found";
      case 500:
        return "Internal Server Error";
      default:
        return "OK";
    }
  }

  std::string
  LibuvHttpServer::build_response(const HttpResponse& res)
  {
    std::string response = fmt::format(
        "HTTP/1.1 {} {}\r\n"
        "Content-Type: {}\r\n"
        "Content-Length: {}\r\n"
        "Connection: close\r\n"
        "Access-Control-Allow-Origin: *\r\n",
        res.status,
        status_text(res.status),
        res.contentType,
        res.body.size());

    for (const auto& [name, value] : res.headers)
      response += fmt::format("{}: {}\r\n", name, value);

    response += "\r\n";
    response += res.body;
    return response;
  }

}  // namespace lokinet::webserver
