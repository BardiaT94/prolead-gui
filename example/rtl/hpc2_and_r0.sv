// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Bardia Taghavi
//
// Negative control: HPC2 AND with the fresh random bit tied to 0. PROLEAD must report LEAKAGE.
module hpc2_and_r0 (
    input  logic clk,
    input  logic a_sh0,
    input  logic a_sh1,
    input  logic b_sh0,
    input  logic b_sh1,
    output logic c_sh0,
    output logic c_sh1
);

    hpc2_and u_and (
        .clk  (clk),
        .a_sh0(a_sh0),
        .a_sh1(a_sh1),
        .b_sh0(b_sh0),
        .b_sh1(b_sh1),
        .r    (1'b0),
        .c_sh0(c_sh0),
        .c_sh1(c_sh1)
    );

endmodule
