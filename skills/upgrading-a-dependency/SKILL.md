# Upgrading a dependency

Use this when the ticket changes `package.json` or a lockfile.

- One package per ticket.
- A major bump is high risk. Wait for a human approve. The deterministic local agent does not apply major upgrades, because a migration needs a model or a person.
- A minor or patch bump is medium risk and also waits for a human.
- Lockfile updates are allowed for a dependency ticket. Source under a protected path is not.
