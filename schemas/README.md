Official NFS-e Nacional XSDs, used by the tests to validate the documents we build.

- `production/`: `nfse-esquemas_xsd-v1-01-20260209.zip` (gov.br, documentação atual).
- `restricted/`: `esquemas-xsd-producao-restrita-20261208.zip` (gov.br, produção restrita; layout 1.02 of NT 009).

One local edit: `production/tiposSimples_v1.01.xsd` writes the `TSSerieDPS` pattern as `^0{0,4}\d{1,5}$`.
XSD patterns have no anchors, so libxml2 (xmllint) reads `^` and `$` literally and rejects every
series; the anchors were dropped. The restricted package already ships the pattern without them.

The XSDs are official publications of the NFS-e Nacional system, included here only for the tests; the MIT
license covers the rest of the repository.
