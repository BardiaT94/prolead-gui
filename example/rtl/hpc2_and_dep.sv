// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Bardia Taghavi
//
// HPC2 AND computing a & a: both inputs use the same shares. Stays secure (HPC2 is PINI).
module hpc2_and_dep (
    input  logic clk,
    input  logic a_sh0,
    input  logic a_sh1,
    input  logic r,
    output logic c_sh0,
    output logic c_sh1
);

    hpc2_and u_and (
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
