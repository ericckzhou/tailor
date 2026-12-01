import { useEffect, useState } from "react";
import { api } from "./api/endpoints";
import type { RewriteStatus } from "./api/types";
import { AiToggle } from "./components/AiToggle";
import { AI_OFF, AiContext } from "./components/aiContext";
import { ThemeToggle } from "./components/ThemeToggle";
import { ApplicationsPage } from "./pages/ApplicationsPage";
import { ProfilePage } from "./pages/ProfilePage";
import { SettingsPage } from "./pages/SettingsPage";
import { TailorPage } from "./pages/TailorPage";

export const TABS = [
  { id: "profile", label: "Profile" },
  { id: "tailor", label: "Tailor" },
  { id: "applications", label: "Applications" },
  { id: "settings", label: "Settings" },
] as const;

export type TabId = (typeof TABS)[number]["id"];

export function tabFromHash(hash: string): TabId {
  const id = hash.replace(/^#/, "");
  if (id === "wordings") return "profile"; // wordings are edited on the Profile tab now
  return TABS.find((t) => t.id === id)?.id ?? "profile";
}

export function App() {
  const [tab, setTab] = useState<TabId>(() => tabFromHash(window.location.hash));
  const [rewrite, setRewrite] = useState<RewriteStatus>(AI_OFF);

  useEffect(() => {
    const onHash = () => setTab(tabFromHash(window.location.hash));
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  useEffect(() => {
    api.rewriteStatus().then(setRewrite, () => setRewrite(AI_OFF));
  }, []);

  return (
    <div className={tab === "tailor" ? "app app-fixed" : "app"}>
      <header className="topbar">
        <div className="page topbar-inner">
          <a className="brand" href="#profile" aria-label="tailor home">
            <span className="brand-mark" aria-hidden="true">
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round">
                <path d="M3.5 3.5h9M8 3.5v9" />
              </svg>
            </span>
            <h1 className="brand-name">Tailor</h1>
          </a>
          <nav className="nav" aria-label="Sections">
            {TABS.map((t) => (
              <a key={t.id} href={`#${t.id}`} aria-current={tab === t.id ? "page" : undefined}>
                {t.label}
              </a>
            ))}
          </nav>
          <AiToggle status={rewrite} onChange={setRewrite} />
          <ThemeToggle />
        </div>
      </header>
      <AiContext.Provider value={rewrite}>
      <main className="page">
        {tab === "profile" && <ProfilePage aiAvailable={rewrite.available} />}
        {/* Kept mounted so a posting and its results survive switching tabs. */}
        <div className="tab-fill" hidden={tab !== "tailor"}>
          <TailorPage aiAvailable={rewrite.available} />
        </div>
        {tab === "applications" && <ApplicationsPage />}
        {tab === "settings" && <SettingsPage />}
      </main>
      </AiContext.Provider>
    </div>
  );
}
