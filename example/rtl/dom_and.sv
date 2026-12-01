// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Bardia Taghavi
//
// First-order DOM AND, two shares (Gross et al., "Domain-Oriented Masking", 2016).
// c = a & b. Each domain keeps its own product a_shi & b_shi. The two cross products
// a_sh0 & b_sh1 and a_sh1 & b_sh0 are masked with r and registered before they meet
// the other domain. Secure when a and b are independently shared; the example uses it
// to show what happens when they are not.
// Latency 1 cycle, 1 fresh random bit per operation.
module dom_and (
    input  logic clk,
    input  logic a_sh0,
    input  logic a_sh1,
    input  logic b_sh0,
    input  logic b_sh1,
    input  logic r,
    output logic c_sh0,
    output logic c_sh1
);

    logic inner0_r, inner1_r, cross0_r, cross1_r;

    always_ff @(posedge clk) begin
        inner0_r <= a_sh0 & b_sh0;
        inner1_r <= a_sh1 & b_sh1;
        cross0_r <= (a_sh0 & b_sh1) ^ r;
        cross1_r <= (a_sh1 & b_sh0) ^ r;
    end

    assign c_sh0 = inner0_r ^ cross0_r;
    assign c_sh1 = inner1_r ^ cross1_r;

endmodule
