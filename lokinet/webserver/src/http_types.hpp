#pragma once

#include <string>
#include <unordered_map>
#include <utility>
#include <vector>

namespace lokinet::webserver
{
  struct HttpRequest
  {
    std::string method;
    std::string target;
    std::string path;
    std::unordered_map<std::string, std::string> headers;
    std::string body;
  };

  struct HttpResponse
  {
    HttpResponse() = default;
    HttpResponse(int http_status, std::string type, std::string payload)
        : status{http_status}, contentType{std::move(type)}, body{std::move(payload)}
    {}

    int status = 200;
    std::string contentType = "application/json";
    std::string body;
    std::vector<std::pair<std::string, std::string>> headers;
  };
}
