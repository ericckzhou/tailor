import { describe, expect, it, vi } from "vitest";
import { mockApi } from "../test/mockApi";
import { saveDownload, type SavePicker } from "./saveFile";

const PATH = "/api/profile/resume.pdf";

function pickerWriting() {
  const write = vi.fn(async () => undefined);
  const close = vi.fn(async () => undefined);
  const picker = vi.fn(async () => ({ createWritable: async () => ({ write, close }) })) as unknown as SavePicker &
    ReturnType<typeof vi.fn>;
  return { picker, write, close };
}

describe("saveDownload", () => {
  it("asks where to save, then writes the fetched file there", async () => {
    mockApi({ [`GET ${PATH}`]: { raw: "%PDF-1.5" } });
    const { picker, write, close } = pickerWriting();

    expect(await saveDownload(PATH, "Jane-Doe-Resume.pdf", picker)).toBe("saved");

    expect(picker).toHaveBeenCalledWith(expect.objectContaining({ suggestedName: "Jane-Doe-Resume.pdf" }));
    const written = (write.mock.calls[0] as unknown as [Blob])[0];
    expect(await written.text()).toBe("%PDF-1.5");
    expect(close).toHaveBeenCalled();
  });

  it("does nothing when the dialog is cancelled", async () => {
    mockApi({ [`GET ${PATH}`]: { raw: "%PDF-1.5" } });
    const picker = vi.fn(async () => {
      throw new DOMException("The user aborted a request.", "AbortError");
    }) as unknown as SavePicker;

    expect(await saveDownload(PATH, "R.pdf", picker)).toBe("cancelled");
  });

  it("reports a server error instead of writing", async () => {
    mockApi({ [`GET ${PATH}`]: { status: 500, body: { detail: "pdflatex failed" } } });
    const { picker, write } = pickerWriting();

    await expect(saveDownload(PATH, "R.pdf", picker)).rejects.toThrow("pdflatex failed");
    expect(write).not.toHaveBeenCalled();
  });

  it("falls back to a normal download without a save dialog", async () => {
    mockApi({ [`GET ${PATH}`]: { raw: "%PDF-1.5" } });
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:resume");
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      expect(this.download).toBe("R.pdf");
      expect(this.href).toBe("blob:resume");
    });

    expect(await saveDownload(PATH, "R.pdf", null)).toBe("downloaded");
    expect(click).toHaveBeenCalledOnce();
  });
});
