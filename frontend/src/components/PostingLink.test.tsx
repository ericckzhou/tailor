import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import type { FetchedPosting } from "../api/types";
import { mockApi } from "../test/mockApi";
import { PostingLink } from "./PostingLink";

const FETCHED: FetchedPosting = {
  text: "Backend Developer\nInitech\n\nPython",
  company: "Initech",
  role: "Backend Developer",
  url: "https://job-boards.greenhouse.io/initech/jobs/1",
};

function Harness({ onFetched, disabled = false }: { onFetched: (p: FetchedPosting) => void; disabled?: boolean }) {
  const [url, setUrl] = useState("");
  return <PostingLink url={url} onUrlChange={setUrl} onFetched={onFetched} disabled={disabled} />;
}

describe("PostingLink", () => {
  it("fetches the posting at the link", async () => {
    const calls = mockApi({ "POST /api/tailor/fetch-posting": { body: FETCHED } });
    const onFetched = vi.fn();
    const user = userEvent.setup();
    render(<Harness onFetched={onFetched} />);
    const fetchButton = screen.getByRole("button", { name: "Fetch posting" });
    expect(fetchButton).toBeDisabled();

    await user.type(screen.getByLabelText(/Posting link/), "https://boards.greenhouse.io/initech/jobs/1");
    await user.click(fetchButton);
    expect(onFetched).toHaveBeenCalledWith(FETCHED);
    expect(calls[0]?.body).toEqual({ url: "https://boards.greenhouse.io/initech/jobs/1" });
  });

  it("fetches on Enter", async () => {
    mockApi({ "POST /api/tailor/fetch-posting": { body: FETCHED } });
    const onFetched = vi.fn();
    const user = userEvent.setup();
    render(<Harness onFetched={onFetched} />);
    await user.type(screen.getByLabelText(/Posting link/), "https://jobs.example/1{Enter}");
    expect(onFetched).toHaveBeenCalledOnce();
  });

  it("says why a link can't be read, so the posting can be pasted instead", async () => {
    mockApi({
      "POST /api/tailor/fetch-posting": { status: 422, body: { detail: "the page answered 429. Paste the posting instead." } },
    });
    const onFetched = vi.fn();
    const user = userEvent.setup();
    render(<Harness onFetched={onFetched} />);
    await user.type(screen.getByLabelText(/Posting link/), "https://www.linkedin.com/jobs/view/1");
    await user.click(screen.getByRole("button", { name: "Fetch posting" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Couldn't read that link: the page answered 429. Paste the posting instead.",
    );
    expect(onFetched).not.toHaveBeenCalled();
  });

  it("shows progress and can't be fetched twice at once", async () => {
    let answer: (value: { body: FetchedPosting }) => void = () => {};
    mockApi({ "POST /api/tailor/fetch-posting": () => new Promise((resolve) => (answer = resolve)) });
    const user = userEvent.setup();
    render(<Harness onFetched={vi.fn()} />);
    await user.type(screen.getByLabelText(/Posting link/), "https://jobs.example/1");
    await user.click(screen.getByRole("button", { name: "Fetch posting" }));
    expect(screen.getByRole("button", { name: "Fetching…" })).toBeDisabled();
    answer({ body: FETCHED });
    expect(await screen.findByRole("button", { name: "Fetch posting" })).toBeEnabled();
  });

  it("is disabled while the page is busy", async () => {
    const user = userEvent.setup();
    render(<Harness onFetched={vi.fn()} disabled />);
    await user.type(screen.getByLabelText(/Posting link/), "https://jobs.example/1");
    expect(screen.getByRole("button", { name: "Fetch posting" })).toBeDisabled();
  });
});
