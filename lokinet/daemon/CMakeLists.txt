set(exetargets lokinet)

if(APPLE)
  add_executable(lokinet lokinet.swift)
  target_compile_options(lokinet BEFORE PRIVATE -target x86_64-apple-macos${CMAKE_OSX_DEPLOYMENT_TARGET})
else()
  add_executable(lokinet lokinet.cpp)
endif()
add_executable(lokinet-vpn lokinet-vpn.cpp)
add_executable(dispatch-exit-auth-lmq dispatch-exit-auth-lmq.cpp)
add_executable(lokinet-rpc-mock lokinet-rpc-mock.cpp)
enable_lto(lokinet lokinet-vpn dispatch-exit-auth-lmq lokinet-rpc-mock)
list(APPEND exetargets lokinet-vpn)
list(APPEND exetargets dispatch-exit-auth-lmq)
list(APPEND exetargets lokinet-rpc-mock)

if(CMAKE_SYSTEM_NAME MATCHES "Linux" OR WIN32)
  add_executable(
    lokinet-webserver
    ../webserver/src/exit_mode_manager.cpp
    ../webserver/src/lokinet_webserver.cpp
    ../webserver/src/managed_exit_runtime.cpp
    ../webserver/src/http_server_libuv.cpp
    ../webserver/src/process_supervisor.cpp
    ../webserver/src/webserver_app.cpp
  )
  enable_lto(lokinet-webserver)
  list(APPEND exetargets lokinet-webserver)
  target_link_libraries(lokinet-webserver PRIVATE lokinet-config lokinet-amalgum cpr::cpr)
  if(NOT WIN32)
    find_package(OpenSSL REQUIRED)
    target_link_libraries(lokinet-webserver PRIVATE OpenSSL::SSL OpenSSL::Crypto)
  endif()

  if(EMBED_WEBGUI)
    set(webgui_dist_dir "${PROJECT_SOURCE_DIR}/webserver/webgui/dist")
    if(NOT EXISTS "${webgui_dist_dir}/index.html")
      message(
        FATAL_ERROR
          "EMBED_WEBGUI=ON requires webserver/webgui/dist/index.html. Build the web GUI first with 'npm run build' in webserver/webgui.")
    endif()

    file(
      GLOB_RECURSE webgui_dist_files
      RELATIVE "${webgui_dist_dir}"
      LIST_DIRECTORIES false
      CONFIGURE_DEPENDS
      "${webgui_dist_dir}/*")
    list(SORT webgui_dist_files)

    if(NOT webgui_dist_files)
      message(FATAL_ERROR "EMBED_WEBGUI=ON but no files were found in ${webgui_dist_dir}")
    endif()

    set(webgui_generated_dir "${PROJECT_BINARY_DIR}/generated/webserver")
    set(webgui_embedded_header "${webgui_generated_dir}/embedded_webgui.hpp")
    set(webgui_embedded_source "${webgui_generated_dir}/embedded_webgui.cpp")
    set(webgui_dist_depends)
    foreach(webgui_file IN LISTS webgui_dist_files)
      list(APPEND webgui_dist_depends "${webgui_dist_dir}/${webgui_file}")
    endforeach()

    add_custom_command(
      OUTPUT "${webgui_embedded_header}" "${webgui_embedded_source}"
      COMMAND
        ${CMAKE_COMMAND}
        "-DINPUT_DIR=${webgui_dist_dir}"
        "-DOUTPUT_HEADER=${webgui_embedded_header}"
        "-DOUTPUT_SOURCE=${webgui_embedded_source}"
        "-DFILES=${webgui_dist_files}"
        -P
        ${PROJECT_SOURCE_DIR}/cmake/embed_webgui.cmake
      DEPENDS
        ${webgui_dist_depends}
        ${PROJECT_SOURCE_DIR}/cmake/embed_webgui.cmake
      VERBATIM)

    add_custom_target(
      lokinet-webserver-embedded-assets
      DEPENDS "${webgui_embedded_header}" "${webgui_embedded_source}")
    add_dependencies(lokinet-webserver lokinet-webserver-embedded-assets)

    target_sources(
      lokinet-webserver
      PRIVATE
        "${webgui_embedded_header}"
        "${webgui_embedded_source}")
    target_include_directories(lokinet-webserver PRIVATE "${webgui_generated_dir}")
    target_compile_definitions(lokinet-webserver PRIVATE LOKINET_EMBED_WEBGUI=1)
    message(STATUS "Embedding webserver/webgui/dist into lokinet-webserver")
  else()
    message(STATUS "Not embedding webserver/webgui/dist into lokinet-webserver")
  endif()
endif()

if(WITH_BOOTSTRAP)
  add_executable(lokinet-bootstrap lokinet-bootstrap.cpp)
  list(APPEND exetargets lokinet-bootstrap)
  enable_lto(lokinet-bootstrap)
endif()


if(TRACY_ROOT)
  target_sources(lokinet PRIVATE ${TRACY_ROOT}/TracyClient.cpp)
endif()

set(should_install ON)
set(SETCAP)

if(CMAKE_SYSTEM_NAME MATCHES "Linux")
  option(WITH_SETCAP "use setcap when installing" ON)
  if(WITH_SETCAP)
    find_program(SETCAP NAMES setcap HINTS /sbin /usr/sbin)
    if(SETCAP)
      message(STATUS "Found setcap binary: ${SETCAP}")
    else()
      message(WARNING "cannot find setcap binary you will not be able use the install targets unless you use -DWITH_SETCAP=OFF")
      set(should_install OFF)
    endif()
  endif()
endif()

if(WITH_BOOTSTRAP)
  target_link_libraries(lokinet-bootstrap PUBLIC cpr::cpr)
  if(NOT WIN32)
    find_package(OpenSSL REQUIRED)
    # because debian sid's curl doesn't link against openssl for some godawful cursed reason
    target_link_libraries(lokinet-bootstrap PUBLIC OpenSSL::SSL OpenSSL::Crypto)
  endif()
endif()

target_link_libraries(dispatch-exit-auth-lmq PRIVATE cpr::cpr)
if(NOT WIN32)
  find_package(OpenSSL REQUIRED)
  target_link_libraries(dispatch-exit-auth-lmq PRIVATE OpenSSL::SSL OpenSSL::Crypto)
endif()

# cmake interface library for bunch of cmake hacks to fix final link order
add_library(hax_and_shims_for_cmake INTERFACE)
if(WIN32)
  target_link_libraries(hax_and_shims_for_cmake INTERFACE uvw oxenmq::oxenmq -lws2_32 -lshlwapi -ldbghelp -luser32 -liphlpapi -lpsapi -luserenv)
endif()

foreach(exe ${exetargets})
  if(WIN32)
    target_sources(${exe} PRIVATE ${CMAKE_BINARY_DIR}/${exe}.rc)
    target_link_libraries(${exe} PRIVATE -static-libstdc++ -static-libgcc --static -Wl,--pic-executable,-e,mainCRTStartup,--subsystem,console:5.00)
  elseif(CMAKE_SYSTEM_NAME MATCHES "FreeBSD")
    target_link_directories(${exe} PRIVATE /usr/local/lib)
  endif()
  target_link_libraries(${exe} PUBLIC lokinet-amalgum hax_and_shims_for_cmake)
  if(STRIP_SYMBOLS)
    add_custom_command(TARGET ${exe}
      POST_BUILD
      COMMAND ${CMAKE_OBJCOPY} ARGS --only-keep-debug $<TARGET_FILE:${exe}> $<TARGET_FILE:${exe}>.debug
      COMMAND ${CMAKE_STRIP} ARGS --strip-all $<TARGET_FILE:${exe}>)
  endif()
  target_include_directories(${exe} PUBLIC "${PROJECT_SOURCE_DIR}")
  if(should_install)
    if(APPLE)
      install(TARGETS ${exe}
        BUNDLE DESTINATION "${PROJECT_BINARY_DIR}"
        RUNTIME DESTINATION "."
        COMPONENT lokinet)
    else()
      install(TARGETS ${exe} RUNTIME DESTINATION bin COMPONENT lokinet)
    endif()
  endif()
endforeach()

if(TARGET lokinet-webserver)
  target_link_libraries(lokinet-webserver PRIVATE CURL::libcurl)
  if(NOT WIN32)
    target_link_libraries(lokinet-webserver PRIVATE OpenSSL::SSL OpenSSL::Crypto)
  endif()
endif()

if(SETCAP)
  install(CODE "execute_process(COMMAND ${SETCAP} cap_net_admin,cap_net_bind_service=+eip ${CMAKE_INSTALL_PREFIX}/bin/lokinet)")
endif()

if(STRIP_SYMBOLS)
  add_custom_target(symbols ALL
    COMMAND ${CMAKE_COMMAND} -E tar cJf ${CMAKE_CURRENT_BINARY_DIR}/debug-symbols.tar.xz $<TARGET_FILE:lokinet>.debug
    DEPENDS lokinet)
endif()
