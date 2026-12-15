import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { AddressComparison } from "../security/address-comparison";
import { EnforcementTag, RiskBadge } from "../security/risk-badge";

describe("RiskBadge", () => {
  it.each(["LOW", "MEDIUM", "HIGH", "CRITICAL", "UNKNOWN"] as const)("%s has a text label, not colour alone", (level) => {
    const { container } = render(<RiskBadge level={level} />);
    expect(container.textContent).toMatch(/Risk: (Low|Medium|High|Critical|Unknown)/);
    expect(container.querySelector("svg")).not.toBeNull();
  });
  it("never renders a percentage or probability", () => {
    const { container } = render(<RiskBadge level="HIGH" />);
    expect(container.textContent).not.toMatch(/%|probab/i);
  });
});

describe("EnforcementTag", () => {
  it("distinguishes on-chain enforcement from advisory checks", () => {
    render(
      <>
        <EnforcementTag kind="onchain" />
        <EnforcementTag kind="advisory" />
      </>,
    );
    expect(screen.getByText(/Enforced on-chain/)).toBeInTheDocument();
    expect(screen.getByText(/Advisory/)).toBeInTheDocument();
  });
});

describe("AddressComparison", () => {
  const a = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWXYZ";
  const b = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABWXYZ";
  it("explains that similar addresses are different accounts", () => {
    render(<AddressComparison trusted={a} proposed={b} />);
    expect(screen.getByText(/These are different accounts/)).toBeInTheDocument();
    expect(screen.getByText(/Similarity alone does not prove fraud/)).toBeInTheDocument();
  });
  it("reports identical addresses", () => {
    render(<AddressComparison trusted={a} proposed={a} />);
    expect(screen.getByText("The addresses are identical.")).toBeInTheDocument();
  });
});
