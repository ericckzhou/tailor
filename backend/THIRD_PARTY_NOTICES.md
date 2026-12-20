# Tailor backend third-party notices

The packaged LaTeX preamble and the source repository's sample résumé adapt
[Jake Gutierrez's resume.tex](https://github.com/jakegut/resume/blob/78de3c917058f79387b0913cf884ccc2e9a66b8c/resume.tex),
which credits [Sourabh Bajaj's resume](https://github.com/sb2nov/resume).
Tailor adapted the preamble for its renderer and replaced the example résumé
content with a synthetic fixture. The original MIT terms apply to the inherited
material. The [Jake Gutierrez notice](licenses/jake-resume-MIT.txt) is from the
[upstream license](https://github.com/jakegut/resume/blob/3e64a933141a7cda3a328f0743f73a201628a4ba/LICENSE).
The [Sourabh Bajaj notice](licenses/sb2nov-resume-MIT.txt) is from the
[2015 upstream license](https://github.com/sb2nov/resume/blob/23a4c800c668a79edcea4746ff004143ace00179/LICENSE).

The Awesome-CV and ModernCV test inputs reference those classes by name. Their
class files and assets are separate dependencies and are absent from the build.
The ATS fixtures exercise example payloads and form structures. No provider SDK
or site script is shipped with those fixtures.

| Direct Python dependency | License in the locked distribution |
| --- | --- |
| Anthropic SDK, FastAPI, MCP, Pydantic, ruamel.yaml | MIT |
| HTTPX, Jinja2, pypdf, Uvicorn | BSD-3-Clause |
| Pillow | MIT-CMU and bundled codec/library notices |
| pypdfium2 | Apache-2.0 OR BSD-3-Clause, with additional terms for the bundled PDFium binary |

The backend packages contain Tailor code and the adapted template. They resolve
Python dependencies separately. Preserve upstream license files if separately
redistributing any dependency, including the pypdfium2 and Pillow binary and
codec notices, certifi's MPL-2.0-covered certificate data, and Windows
pywin32 component notices. The Anthropic SDK grant is separate from the
Anthropic service and Claude Code CLI terms. MiKTeX, TeX Live, inference engines,
and model weights are separately obtained.
