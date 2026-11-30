import { getJson, postForResponse, postJson } from "./client";
import type {
  ApplicationRecord,
  BulletResult,
  BulletsResponse,
  CheckResult,
  ImportPreview,
  NewApplication,
  PdfPreview,
  ProfileStatus,
  Reproduction,
  RewordResponse,
  Rewordings,
  RewriteStatus,
  SuggestResponse,
  TailorOptions,
  TailorPreview,
} from "./types";

const bullet = (id: string) => `/api/profile/bullets/${encodeURIComponent(id)}`;

/** Adds ``rewordings`` to a request body only when there are any. */
export function withRewordings<T extends object>(body: T, rewordings: Rewordings | undefined): T & { rewordings?: Rewordings } {
  return rewordings && Object.keys(rewordings).length > 0 ? { ...body, rewordings } : body;
}

export const api = {
  profile: () => getJson<ProfileStatus>("/api/profile"),
  previewImport: (tex: string) => postJson<ImportPreview>("/api/profile/import/preview", { tex }),
  importProfile: (tex: string, overwrite: boolean) =>
    postJson<ImportPreview & { profile_version: string }>("/api/profile/import", { tex, overwrite }),
  verify: () => getJson<Reproduction>("/api/profile/verify"),

  bullets: () => getJson<BulletsResponse>("/api/profile/bullets"),
  checkWording: (bulletId: string, text: string) => postJson<CheckResult>(`${bullet(bulletId)}/variants/check`, { text }),
  addWording: (bulletId: string, text: string, version: string) =>
    postJson<BulletResult & { variant_id: string }>(`${bullet(bulletId)}/variants`, { text, profile_version: version }),
  removeWording: (bulletId: string, variantId: string, version: string) =>
    postJson<BulletResult>(`${bullet(bulletId)}/variants/${encodeURIComponent(variantId)}/remove`, {
      profile_version: version,
    }),
  retire: (bulletId: string, retired: boolean, version: string) =>
    postJson<BulletResult>(`${bullet(bulletId)}/retire`, { retired, profile_version: version }),

  rewriteStatus: () => getJson<RewriteStatus>("/api/rewrite/status"),
  suggest: (bulletId: string, posting: string | null, count = 3) =>
    postJson<SuggestResponse>("/api/rewrite/suggest", { bullet_id: bulletId, posting, count }),

  rewordResume: (posting: string, options: TailorOptions) =>
    postJson<RewordResponse>("/api/rewrite/resume", { posting, options }),

  tailorPreview: (posting: string, options: TailorOptions, rewordings: Rewordings = {}) =>
    postJson<TailorPreview>("/api/tailor/preview", withRewordings({ posting, options }, rewordings)),
  tailorPdf: async (
    posting: string,
    options: TailorOptions,
    fitOnePage: boolean,
    rewordings: Rewordings = {},
  ): Promise<PdfPreview> => {
    const body = withRewordings({ posting, options, fit_one_page: fitOnePage }, rewordings);
    const response = await postForResponse("/api/tailor/pdf", body);
    return {
      blob: await response.blob(),
      pages: Number(response.headers.get("x-tailor-pages") ?? "0"),
      fits: response.headers.get("x-tailor-fits") === "true",
      options: JSON.parse(response.headers.get("x-tailor-options") ?? "{}") as TailorOptions,
    };
  },

  applications: () => getJson<{ applications: ApplicationRecord[] }>("/api/applications"),
  createApplication: (application: NewApplication) =>
    postJson<ApplicationRecord>("/api/applications", withRewordings(application, application.rewordings)),
};

export const links = {
  profilePdf: "/api/profile/resume.pdf",
  applicationPdf: (id: string) => `/api/applications/${encodeURIComponent(id)}/resume.pdf`,
};
