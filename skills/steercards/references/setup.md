# CLI installation and recovery

Open the intended project in a shell-enabled session. Follow the Steercards Agent connection prompt for this client and operating system. Send the one-use installation code via stdin. Keep its exact endpoint and use project `.env`. The installer protects existing keys and checks the connection once.

When the installer returns `confirmation-required`, ask its question and wait for the user to select keep or replace. On success use `setup.cliPath` immediately. If a code may have been consumed, inspect whether the key was saved without printing it. Preserve saved credentials, rerun plain setup, and run `doctor --connect`. Check code status before requesting another code. Preserve reused keys.

To preview a migration, run the chosen exact npm version with `setup --client CLIENT --cwd . --dry-run`. Setup removes unmodified owned project server entries and reports any manual review in nextSteps. Back up customized skills before merging. Shared desktop or manually configured entries require individual review. Use CLI commands from a host with a project shell. A project launcher checks for optional updates on first use and periodically afterward. Run the suggested exact version only after the user chooses to update.
