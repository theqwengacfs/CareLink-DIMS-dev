# Source provenance and ownership — development guide

This is a technical evidence aid, **not a declaration of ownership, licence, contributor agreement or legal advice**. This repository is public: no client-side gate, password prompt, compiled app or notice can prevent copies of source or Git history. Do not add a copyright holder, licence, assignment or contributor agreement without an authorized decision and legal review.

## Reproducible inventory of a committed source tree

`node tools/source-provenance.mjs` prints a deterministic JSON inventory of the current Git `HEAD` commit and tree, each tracked blob's path, Git mode, byte count and SHA-256. It reads committed blobs, not the contents of working files. It refuses to produce an inventory if there are staged, unstaged or non-ignored untracked changes. A read-only diagnostic for the **committed tree only** is available as `node tools/source-provenance.mjs --allow-dirty`; the output explicitly marks the working tree dirty. The diagnostic must not be described as a fingerprint of the uncommitted app or a release.

The tool does not read ignored files, Git configuration, credentials, live systems or patient workbooks, and it refuses unsupported submodule entries. Filenames and hashes may themselves be sensitive: review them before sharing. The inventory does not provide signatures, independent time-stamping, contributor identity verification, licensing, provenance of external assets, dependency integrity, privacy clearance or proof that a source tree was deployed. A hash can only help compare bytes against a separately trusted reference. Keep release evidence in approved access-controlled storage; do not commit generated inventories or private contracts into this public repository. The tool does not reset, commit, push, publish or deploy anything.

## Review before release

- Obtain owner/legal decisions on authorship, employment or contractor terms, assignment, external dependencies, artwork and permissions. Do not infer terms from commit metadata or this inventory.
- Review branch protection and authorized maintainers using the organization's actual GitHub administration process. Repository configuration and hosting credentials are outside this source tool.
- Complete the separate privacy, security, clinical, accounting, offline-recovery and device acceptance gates. A clean Git tree does not establish any of them.
- After an authorized commit, an approved reviewer may record the commit/tree and inventory in trusted storage and, if required, arrange independently verified signing or attestation. Establish a trusted identity and key-management process first.

`node v6/test/source-provenance.mjs` tests a disposable repository with synthetic files, including a symlink, changed and untracked files, and a second commit. It is not a review of the real repository's authorship or release.
