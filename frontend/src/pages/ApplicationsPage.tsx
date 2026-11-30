import { api, links } from "../api/endpoints";
import { ErrorNotice, InfoNotice } from "../components/Notice";
import { useLoad } from "../components/useLoad";

export function ApplicationsPage() {
  const list = useLoad(api.applications);
  if (list.loading && !list.data) return <p>Loading…</p>;
  const applications = list.data?.applications ?? [];
  return (
    <section>
      <h2>Applications</h2>
      <ErrorNotice error={list.error} />
      {list.data && applications.length === 0 && (
        <InfoNotice>No applications yet. Tailor your resume to a job and save it to start the list.</InfoNotice>
      )}
      {applications.length > 0 && (
        <div className="table-wrap">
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
                  <td>{a.date}</td>
                  <td>{a.company}</td>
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
                    <a href={links.applicationPdf(a.id)} download>
                      {a.pdf_filename}
                    </a>{" "}
                    <span className="muted">
                      {a.tailored ? "tailored" : "as is"}
                      {a.pages !== null && ` · ${a.pages}p`}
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
