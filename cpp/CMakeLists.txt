cmake_minimum_required(VERSION 3.13)
project(LoraDynamicProtocol VERSION 1.0.0 LANGUAGES CXX)

add_library(ldp
  src/ldp/config.cpp src/ldp/ground_node.cpp src/ldp/messages.cpp src/ldp/phy.cpp
  src/ldp/protocol.cpp src/ldp/rocket_node.cpp src/ldp/scan.cpp)
target_include_directories(ldp PUBLIC src)
target_compile_features(ldp PUBLIC cxx_std_11)
set(CMAKE_CXX_EXTENSIONS OFF)
if(NOT MSVC)
  set(LDP_WARNINGS -Wall -Wextra -Wpedantic)
  target_compile_options(ldp PRIVATE ${LDP_WARNINGS})
endif()

# Examples and tests only when building this folder itself, not when it is a dependency.
if(CMAKE_CURRENT_SOURCE_DIR STREQUAL CMAKE_SOURCE_DIR)
  foreach(example desktop_sim custom_radio)
    add_executable(${example} examples/${example}/main.cpp)
    target_link_libraries(${example} PRIVATE ldp)
    target_compile_options(${example} PRIVATE ${LDP_WARNINGS})
  endforeach()

  enable_testing()
  foreach(test test_vectors test_messages test_nodes)
    add_executable(${test} test/${test}.cpp)
    target_link_libraries(${test} PRIVATE ldp)
    target_compile_options(${test} PRIVATE ${LDP_WARNINGS})
    add_test(NAME ${test} COMMAND ${test} ${CMAKE_CURRENT_SOURCE_DIR}/test/vectors.txt)
  endforeach()
endif()
