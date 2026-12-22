import { renderToStaticMarkup as render } from "react-dom/server";
import { expect, it } from "vitest";
import { SeatCount, SplitTicket } from "@/components/SplitTicket";

it("puts the answer on a ticket's face and its price and note on the stub", () => {
  const html = render(
    <SplitTicket label="Rare: under 75 copies" price="$6.33" note="25% chance" mark="empty" />,
  );
  const [face, stub] = html.split('class="split-ticket-stub"');
  expect(face).toContain("Rare");
  expect(face).toContain('<span class="answer-detail">under 75 copies</span>');
  expect(face).toContain('data-mark="empty"');
  expect(stub).toContain("$6.33");
  expect(stub).toContain("25% chance");
});

it("leaves a ticket nobody can pick here without a mark", () => {
  expect(render(<SplitTicket label="Not PSA" price="$5.78" note="Invite" />)).not.toContain("data-mark");
});

it("counts the seats in words and in one bar each, and gives the time only while it runs", () => {
  const html = render(<SeatCount taken={2} of={4} left={22 * 60} />);
  expect(html).toContain("2 of 4 taken");
  expect(html.match(/<i /g)?.length).toBe(2);
  expect(html.match(/<i\b/g)?.length).toBe(4);
  expect(html).toContain("22m left");
  expect(render(<SeatCount taken={4} of={4} />)).not.toContain("left");
});
