# Code Mode

Prefer the project CLI for a single operation, including a write. Use `code` when a later call needs a previous result or the same operation repeats across cards on one board. Use the project launcher and the user's board ID. The program runs synchronously in an isolated JavaScript runtime with the same server permissions and claim fences as `call`.

To summarize several cards, pass their keys from the request and return only the fields needed. Each call runs in sequence over the same connection.

```sh
node -- .steercards/cli/codex.mjs code --board 186 <<'JS'
return ['SC-1530', 'SC-1537'].map(key => {
  const { card } = call('get_card', { card: key });
  return { key: card.key, title: card.title, url: card.url };
});
JS
```

For example, when asked to add the same comment to two specific cards, supply their database IDs. Include the current fence on tools that require one.

```sh
node -- .steercards/cli/codex.mjs code --board 186 --write <<'JS'
const updated = [];
for (const cardId of [42, 57]) {
  const { card } = call('get_card', { cardId });
  call('add_comment', { cardId: card.id, body: 'Ready for review.' });
  updated.push(card.key);
}
return updated;
JS
```

Read-only programs omit `--write`. Use `call(name, arguments)` for product data. Existing read programs can keep using `JSON.parse(board())` and `JSON.parse(card(id))`. The CLI inserts the selected board ID on every call. Use `describe NAME` for the server's argument schema.

- Reads support `get_board`, `get_card`, `get_card_context`, `list_comments` and `list_archived_cards`.
- Writes support `move_card`, `start_card`, `submit_card`, `set_card_task`, `create_card`, `update_card`, `set_card_property_value`, `add_comment`, `archive_card`, `restore_card`, `set_agent_status`, `clear_agent_status` and `finish_agent_run`. Use the ordinary CLI for other tools.
- Return a JSON value. Each program has an eight-second deadline, 20 tool calls, 12 MiB of guest memory, 16 KiB of source and final output, and 512 KiB per tool input or result. A paginated or incomplete response sets `complete: false`.
- Each write takes effect separately. On a tool error the sequence stops, exits nonzero and reports its write attempts in order. Earlier `confirmed` writes remain applied. Read the affected state for any `unconfirmed` write before continuing from the first unfinished item. If the CLI process itself was interrupted, inspect all affected cards before resuming.
