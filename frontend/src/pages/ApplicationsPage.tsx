import { api, links } from "../api/endpoints";
import { ErrorNotice, InfoNotice } from "../components/Notice";
import { PageHeader, plural, Stats } from "../components/PageHeader";
import { useLoad } from "../components/useLoad";

export function ApplicationsPage() {
  const list = useLoad(api.applications);
  if (list.loading && !list.data) return <p className="loading">Loading…</p>;
  const applications = list.data?.applications ?? [];
  const companies = new Set(applications.map((a) => a.company.trim().toLowerCase())).size;
  return (
    <section>
      <PageHeader step="Step 3 · Track" title="Applications">
        {applications.length > 0 && (
          <Stats
            items={[
              [applications.length, plural(applications.length, "application")],
              [companies, companies === 1 ? "company" : "companies"],
            ]}
          />
        )}
      </PageHeader>
      <ErrorNotice error={list.error} />
      {list.data && applications.length === 0 && (
        <div className="empty">
          <InfoNotice>No applications yet. Tailor your resume to a job and save it to start the list.</InfoNotice>
        </div>
      )}
      {applications.length > 0 && (
        <div className="card table-card table-wrap">
          <table>
            <thead>
              <tr>
                <th>Date</th>
                <th>Company</th>
                <th>Role</th>
                <th>Resume</th>
              </tr>
            </thead>
            <tbody>
              {applications.map((a) => (
                <tr key={a.id}>
                  <td className="date">{a.date}</td>
                  <td>
                    <span className="company">
                      <span className="avatar avatar-sm" aria-hidden="true">
                        {a.company.trim().charAt(0).toUpperCase() || "?"}
                      </span>
                      {a.company}
                    </span>
                  </td>
                  <td>
                    {a.job_url ? (
                      <a href={a.job_url} target="_blank" rel="noopener noreferrer">
                        {a.role}
                      </a>
                    ) : (
                      a.role
                    )}
                  </td>
                  <td>
                    <span className="file">
                      <a href={links.applicationPdf(a.id)} download>
                        {a.pdf_filename}
                      </a>
                      <span className={a.tailored ? "tag tag-accent" : "tag"}>
                        {a.tailored ? "tailored" : "as is"}
                        {a.pages !== null && ` · ${a.pages}p`}
                      </span>
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
