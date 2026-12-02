import { useEffect, useState } from "react";
import { api } from "./api/endpoints";
import type { RewriteStatus } from "./api/types";
import { AiToggle } from "./components/AiToggle";
import { AI_OFF, AiContext } from "./components/aiContext";
import { ThemeToggle } from "./components/ThemeToggle";
import { ApplicationsPage } from "./pages/ApplicationsPage";
import { CalendarPage } from "./pages/CalendarPage";
import { ProfilePage } from "./pages/ProfilePage";
import { QueuePage } from "./pages/QueuePage";
import { SettingsPage } from "./pages/SettingsPage";
import { TailorPage } from "./pages/TailorPage";

export const TABS = [
  { id: "profile", label: "Profile" },
  { id: "queue", label: "To apply" },
  { id: "tailor", label: "Tailor" },
  { id: "applications", label: "Applications" },
  { id: "calendar", label: "Calendar" },
  { id: "settings", label: "Settings" },
] as const;

export type TabId = (typeof TABS)[number]["id"];

export function tabFromHash(hash: string): TabId {
  const id = hash.replace(/^#/, "").split("/")[0]; // "#applications/<id>" opens one application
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
            {TABS.filter((t) => t.id !== "settings").map((t) => (
              <a key={t.id} href={`#${t.id}`} aria-current={tab === t.id ? "page" : undefined}>
                {t.label}
              </a>
            ))}
          </nav>
          <AiToggle status={rewrite} onChange={setRewrite} />
          <nav className="nav nav-icon" aria-label="Settings">
            <a
              href="#settings"
              className="nav-settings"
              aria-label="Settings"
              title="Settings"
              aria-current={tab === "settings" ? "page" : undefined}
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <circle cx="12" cy="12" r="3" />
                <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
              </svg>
            </a>
          </nav>
          <ThemeToggle />
        </div>
      </header>
      <AiContext.Provider value={rewrite}>
      <main className="page">
        {tab === "profile" && <ProfilePage aiAvailable={rewrite.available} />}
        {tab === "queue" && <QueuePage />}
        {/* Kept mounted so a posting and its results survive switching tabs. */}
        <div className="tab-fill" hidden={tab !== "tailor"}>
          <TailorPage aiAvailable={rewrite.available} />
        </div>
        {tab === "applications" && <ApplicationsPage />}
        {tab === "calendar" && <CalendarPage />}
        {tab === "settings" && <SettingsPage />}
      </main>
      </AiContext.Provider>
    </div>
  );
}
