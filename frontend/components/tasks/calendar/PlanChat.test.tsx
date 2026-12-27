import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ChatMessage } from "@/lib/tasks/calendar/types";

const calendarApi = vi.hoisted(() => ({ chat: vi.fn(), say: vi.fn(), clearChat: vi.fn(), applyProposal: vi.fn(), discardProposal: vi.fn() }));
vi.mock("@/lib/tasks/calendar/api", () => ({ calendarApi }));
import { PlanChat } from "./PlanChat";

const DAY = expect.stringMatching(/^\d{4}-\d\d-\d\d$/);
const TIME = expect.stringMatching(/^\d\d:\d\d$/);
const message = (id: string, fields: Partial<ChatMessage> = {}): ChatMessage => ({
  id, role: "assistant", content: `Message ${id}`, changes: [], warnings: [], status: "none", created_at: "", first_day: null, ...fields,
});
const open = (id: string) => message(id, { status: "open", changes: ["Mon 4 Jan: leave out Study"], warnings: ["Left out: x"], first_day: "2027-01-04" });
const chat = (...messages: ChatMessage[]) => ({ available: true, has_plan: true, messages });

function setup(plans = { version: 0, created: false }, previewing: string | null = null) {
  const props = { onPreview: vi.fn(), onApplied: vi.fn() };
  const view = render(<PlanChat plans={plans} previewing={previewing} {...props} />);
  return { ...props, ...view, again: (next: typeof plans) => view.rerender(<PlanChat plans={next} previewing={previewing} {...props} />) };
}
const box = () => screen.findByRole("textbox", { name: "Message to Claude" });

beforeEach(() => {
  vi.resetAllMocks();
  calendarApi.chat.mockResolvedValue(chat());
});

describe("PlanChat", () => {
  it.each([{ available: false }, { has_plan: false }])("stays out of the way when there is nothing to talk to or about: %o", async (off) => {
    calendarApi.chat.mockResolvedValue({ ...chat(), ...off });
    const { container } = setup({ version: 1, created: true });
    await act(async () => {});
    expect(container).toBeEmptyDOMElement();
    expect(calendarApi.say).not.toHaveBeenCalled();
  });

  it("lets Claude start after a new plan, but not after a changed one or in the middle of a conversation", async () => {
    calendarApi.say.mockResolvedValue([message("m1", { content: "5 h free on Monday. Chores or pleasure?" })]);
    const { again } = setup();
    await box();
    again({ version: 1, created: false });
    await act(async () => {});
    expect(calendarApi.say).not.toHaveBeenCalled();
    again({ version: 2, created: true });
    expect(await screen.findByText(/Chores or pleasure/)).toBeInTheDocument();
    expect(calendarApi.say).toHaveBeenCalledWith(null, DAY, TIME);
    calendarApi.chat.mockResolvedValue(chat(message("m1")));
    again({ version: 3, created: true });
    await screen.findByText("Message m1");
    expect(calendarApi.say).toHaveBeenCalledTimes(1);
  });

  it("sends a message, shows the proposal in the calendar and closes the older one", async () => {
    calendarApi.chat.mockResolvedValue(chat(open("old")));
    let answer: (m: ChatMessage[]) => void = () => {};
    calendarApi.say.mockReturnValue(new Promise((r) => (answer = r)));
    const { onPreview } = setup();
    await userEvent.type(await box(), "No study on Monday{Enter}");
    expect(calendarApi.say).toHaveBeenCalledWith("No study on Monday", DAY, TIME);
    expect(screen.getByText("No study on Monday")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Claude is thinking…");
    expect(screen.getByRole("button", { name: "Apply" })).toBeDisabled();
    await act(async () => answer([message("u1", { role: "user", content: "No study on Monday" }), open("new")]));
    expect(screen.getAllByText("No study on Monday")).toHaveLength(1);
    expect(onPreview).toHaveBeenCalledWith(expect.objectContaining({ id: "new" }));
    expect(screen.getByText("Out of date")).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Apply" })).toHaveLength(1);
    expect(await box()).toHaveValue("");
  });

  it("starts a new line with Shift+Enter, and doesn't send while an input method is composing", async () => {
    setup();
    const input = await box();
    await userEvent.type(input, "a{Shift>}{Enter}{/Shift}b");
    fireEvent.keyDown(input, { key: "Enter", isComposing: true });
    expect(input).toHaveValue("a\nb");
    expect(calendarApi.say).not.toHaveBeenCalled();
  });

  it("gives the text back when Claude can't answer", async () => {
    calendarApi.say.mockRejectedValueOnce(new Error("Claude is busy right now"));
    setup();
    await userEvent.type(await box(), "Hello");
    await userEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(await screen.findByText("Claude is busy right now")).toBeInTheDocument();
    expect(await box()).toHaveValue("Hello");
  });

  it("applies a proposal", async () => {
    calendarApi.chat.mockResolvedValue(chat(open("m1")));
    calendarApi.applyProposal.mockResolvedValue({ ...open("m1"), status: "applied" });
    const { onApplied, onPreview } = setup();
    await userEvent.click(await screen.findByRole("button", { name: "Apply" }));
    expect(await screen.findByText("✓ Applied")).toBeInTheDocument();
    expect(calendarApi.applyProposal).toHaveBeenCalledWith("m1", DAY, TIME);
    expect(onApplied).toHaveBeenCalledTimes(1);
    expect(onPreview).toHaveBeenCalledWith(null);
  });

  it("says when a proposal is out of date", async () => {
    calendarApi.chat.mockResolvedValueOnce(chat(open("m1"))).mockResolvedValueOnce(chat({ ...open("m1"), status: "outdated" }));
    calendarApi.applyProposal.mockRejectedValueOnce(new Error("Something changed since this proposal. Ask for a new one."));
    const { onApplied, onPreview } = setup({ version: 0, created: false }, "m1");
    await userEvent.click(await screen.findByRole("button", { name: "Apply" }));
    expect(await screen.findByText(/Ask for a new one/)).toBeInTheDocument();
    expect(screen.getByText("Out of date")).toBeInTheDocument();
    expect(onPreview).toHaveBeenCalledWith(null);
    expect(onApplied).not.toHaveBeenCalled();
  });

  it("previews, hides and discards", async () => {
    calendarApi.chat.mockResolvedValue(chat(open("m1")));
    calendarApi.discardProposal.mockResolvedValue({ ...open("m1"), status: "discarded" });
    const { onPreview, rerender, onApplied } = setup();
    await userEvent.click(await screen.findByRole("button", { name: "Preview" }));
    expect(onPreview).toHaveBeenLastCalledWith(expect.objectContaining({ id: "m1" }));
    rerender(<PlanChat plans={{ version: 0, created: false }} previewing="m1" onPreview={onPreview} onApplied={onApplied} />);
    await userEvent.click(await screen.findByRole("button", { name: "Hide preview" }));
    expect(onPreview).toHaveBeenLastCalledWith(null);
    await userEvent.click(screen.getByRole("button", { name: "Discard" }));
    expect(await screen.findByText("Discarded")).toBeInTheDocument();
    expect(onApplied).not.toHaveBeenCalled();
  });

  it("clears the conversation after a question", async () => {
    calendarApi.chat.mockResolvedValue(chat(message("m1")));
    calendarApi.clearChat.mockResolvedValue(undefined);
    setup();
    await userEvent.click(await screen.findByRole("button", { name: "Clear the conversation" }));
    await userEvent.click(screen.getByRole("button", { name: "Keep" }));
    expect(calendarApi.clearChat).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Clear the conversation" }));
    await userEvent.click(screen.getByRole("button", { name: "Clear all" }));
    await waitFor(() => expect(screen.queryByText("Message m1")).not.toBeInTheDocument());
    expect(screen.getByText(/Ask for a change in your own words/)).toBeInTheDocument();
  });
});
