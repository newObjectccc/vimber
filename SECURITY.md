# Reporting a security issue

[简体中文](SECURITY.zh-CN.md)

Keep exploit details, credentials, real tasks, terminal logs and unredacted screenshots out of public issues and pull requests.

Use [Report a vulnerability](https://github.com/newObjectccc/vimber/security/advisories/new) when private vulnerability reporting is available. If the link is inactive, open a public issue asking for a private channel and wait for it before sharing details.

Include the affected version and platform, what you expected, what happened, a minimal reproduction with synthetic data and the potential impact. For a cross-component issue, include the host, driver and source versions. Use the commit ID for an unreleased branch. Omit real access tokens, signing keys, personal paths, ticket contents and complete databases.

If credentials have been exposed, revoke or rotate them with the issuer before notifying maintainers. If a plugin signing key is exposed, pause signing and distribution and coordinate a trust update with the host maintainers. Agree on a fix and disclosure plan before publishing details.
