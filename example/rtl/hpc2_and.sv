// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Bardia Taghavi
//
// First-order HPC2 AND, two shares (Cassiers et al., "Hardware Private Circuits",
// IEEE TC 2021, ePrint 2020/185).
// c_shi = a_shi*b_shi ^ (~a_shi)*r ^ a_shi*(b_shj ^ r), j != i.
// Stage 1 registers a, b, r and the refreshed shares b_sh1 ^ r, b_sh0 ^ r: the only places
// where a share meets the other domain, and only through r. Stage 2 registers the partial
// products of each domain. HPC2 is PINI, so it stays secure when a and b share inputs.
// Latency 2 cycles, 1 fresh random bit per operation.
module hpc2_and (
    input  logic clk,
    input  logic a_sh0,
    input  logic a_sh1,
    input  logic b_sh0,
    input  logic b_sh1,
    input  logic r,
    output logic c_sh0,
    output logic c_sh1
);

    // stage 1
    logic a_sh0_r, a_sh1_r, b_sh0_r, b_sh1_r, r_r;
    logic bx0_r;  // b_sh1 ^ r, used by domain 0
    logic bx1_r;  // b_sh0 ^ r, used by domain 1
    // stage 2
    logic m00_r, m0r_r, m0x_r, m11_r, m1r_r, m1x_r;

    always_ff @(posedge clk) begin
        a_sh0_r <= a_sh0;
        a_sh1_r <= a_sh1;
        b_sh0_r <= b_sh0;
        b_sh1_r <= b_sh1;
        r_r     <= r;
        bx0_r   <= b_sh1 ^ r;
        bx1_r   <= b_sh0 ^ r;
    end

    always_ff @(posedge clk) begin
        m00_r <= a_sh0_r & b_sh0_r;
        m0r_r <= ~a_sh0_r & r_r;
        m0x_r <= a_sh0_r & bx0_r;
        m11_r <= a_sh1_r & b_sh1_r;
        m1r_r <= ~a_sh1_r & r_r;
        m1x_r <= a_sh1_r & bx1_r;
    end

    assign c_sh0 = m00_r ^ m0r_r ^ m0x_r;
    assign c_sh1 = m11_r ^ m1r_r ^ m1x_r;

endmodule
