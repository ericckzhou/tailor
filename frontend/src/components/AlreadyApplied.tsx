import { Fragment, useEffect, useState } from "react";
import { api } from "../api/endpoints";
import type { EarlierApplication } from "../api/types";
import { applicationLink } from "../pages/milestones";
import { InfoNotice } from "./Notice";

interface Props {
  company: string;
  role: string;
  /** Link to the posting. */
  url: string;
  /** How long to wait after the last change before asking, so typing doesn't ask on every key. */
  delayMs?: number;
}

const DEFAULT_DELAY_MS = 400;

/** A heads-up when this job was applied to before: the same posting link, or the same company and a similar role. */
export function AlreadyApplied({ company, role, url, delayMs = DEFAULT_DELAY_MS }: Props) {
  const [earlier, setEarlier] = useState<EarlierApplication[]>([]);

  useEffect(() => {
    setEarlier([]);
    const known = url.trim() !== "" || (company.trim() !== "" && role.trim() !== "");
    if (!known) return;
    let current = true;
    const timer = setTimeout(() => {
      api
        .earlierApplications({ company, role, url })
        .then((found) => current && setEarlier(found.applications))
        .catch(() => {
          // Only a hint: when the check fails, the user simply isn't warned.
        });
    }, delayMs);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [company, role, url, delayMs]);

  if (earlier.length === 0) return null;
  return (
    <InfoNotice>
      You may have applied for this job already:{" "}
      {earlier.map((a, index) => (
        <Fragment key={a.id}>
          {index > 0 && "; "}
          <a href={applicationLink(a.id)}>
            {a.role} at {a.company}
          </a>
          , {a.date} ({a.status}){a.reason === "url" && ", same posting link"}
        </Fragment>
      ))}
      .
    </InfoNotice>
  );
}
