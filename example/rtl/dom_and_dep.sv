// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Bardia Taghavi
//
// DOM AND computing a & a: both inputs use the same shares. Leaks (DOM is not PINI).
module dom_and_dep (
    input  logic clk,
    input  logic a_sh0,
    input  logic a_sh1,
    input  logic r,
    output logic c_sh0,
    output logic c_sh1
);

    dom_and u_and (
        .clk  (clk),
        .a_sh0(a_sh0),
        .a_sh1(a_sh1),
        .b_sh0(a_sh0),
        .b_sh1(a_sh1),
        .r    (r),
        .c_sh0(c_sh0),
        .c_sh1(c_sh1)
    );

endmodule
