if(NOT DEFINED INPUT_DIR)
  message(FATAL_ERROR "INPUT_DIR is required")
endif()

if(NOT DEFINED OUTPUT_HEADER)
  message(FATAL_ERROR "OUTPUT_HEADER is required")
endif()

if(NOT DEFINED OUTPUT_SOURCE)
  message(FATAL_ERROR "OUTPUT_SOURCE is required")
endif()

if(NOT DEFINED FILES OR FILES STREQUAL "")
  message(FATAL_ERROR "FILES must contain at least one dist asset")
endif()

get_filename_component(output_header_dir "${OUTPUT_HEADER}" DIRECTORY)
get_filename_component(output_source_dir "${OUTPUT_SOURCE}" DIRECTORY)
file(MAKE_DIRECTORY "${output_header_dir}")
file(MAKE_DIRECTORY "${output_source_dir}")

set(header_content [=[
#pragma once

#include <optional>
#include <string_view>

namespace lokinet::webserver
{
  std::optional<std::string_view>
  find_embedded_webgui_asset(std::string_view path);

  bool
  has_embedded_webgui_assets();
}  // namespace lokinet::webserver
]=])

set(source_content [=[
#include "embedded_webgui.hpp"

#include <array>
#include <cstddef>
#include <optional>
#include <string_view>

namespace lokinet::webserver
{
  namespace
  {
    struct EmbeddedWebGuiAsset
    {
      std::string_view path;
      const unsigned char* data;
      std::size_t size;
    };

]=])

set(asset_entries "")
set(asset_count 0)

foreach(rel IN LISTS FILES)
  file(TO_CMAKE_PATH "${rel}" rel_norm)
  string(MAKE_C_IDENTIFIER "${rel_norm}" ident)
  set(array_name "asset_${ident}_${asset_count}")

  file(READ "${INPUT_DIR}/${rel_norm}" file_hex HEX)
  string(LENGTH "${file_hex}" file_hex_len)
  math(EXPR file_size "${file_hex_len} / 2")

  if(file_size EQUAL 0)
    string(APPEND source_content "    static constexpr unsigned char ${array_name}[] = {0x00};\n\n")
  else()
    string(APPEND source_content "    static constexpr unsigned char ${array_name}[] = {\n      ")
    math(EXPR file_hex_last "${file_hex_len} - 2")
    set(bytes_on_line 0)
    foreach(offset RANGE 0 ${file_hex_last} 2)
      string(SUBSTRING "${file_hex}" ${offset} 2 byte_hex)
      string(APPEND source_content "0x${byte_hex}")
      if(NOT offset EQUAL file_hex_last)
        string(APPEND source_content ", ")
      endif()

      math(EXPR bytes_on_line "${bytes_on_line} + 1")
      if(NOT offset EQUAL file_hex_last AND bytes_on_line EQUAL 12)
        string(APPEND source_content "\n      ")
        set(bytes_on_line 0)
      endif()
    endforeach()
    string(APPEND source_content "\n    };\n\n")
  endif()

  string(REPLACE "\\" "\\\\" rel_cpp "${rel_norm}")
  string(REPLACE "\"" "\\\"" rel_cpp "${rel_cpp}")
  string(APPEND asset_entries "      {\"${rel_cpp}\", ${array_name}, ${file_size}},\n")
  math(EXPR asset_count "${asset_count} + 1")
endforeach()

string(APPEND source_content "    static constexpr std::array<EmbeddedWebGuiAsset, ${asset_count}> kEmbeddedWebGuiAssets{{\n")
string(APPEND source_content "${asset_entries}")
string(APPEND source_content [=[
    }};
  }  // namespace

  std::optional<std::string_view>
  find_embedded_webgui_asset(std::string_view path)
  {
    for (const auto& asset : kEmbeddedWebGuiAssets)
    {
      if (asset.path == path)
        return std::string_view{
            reinterpret_cast<const char*>(asset.data),
            asset.size};
    }

    return std::nullopt;
  }

  bool
  has_embedded_webgui_assets()
  {
    return !kEmbeddedWebGuiAssets.empty();
  }
}  // namespace lokinet::webserver
]=])

file(WRITE "${OUTPUT_HEADER}" "${header_content}")
file(WRITE "${OUTPUT_SOURCE}" "${source_content}")
