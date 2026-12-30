# Database Charts for Confluence

[![Check](https://github.com/srcplugins/atlassian-confluence-database-charts/actions/workflows/check.yml/badge.svg?branch=main)](https://github.com/srcplugins/atlassian-confluence-database-charts/actions/workflows/check.yml?query=branch%3Amain)

**Database totals and charts on your Confluence pages.**

Stop exporting Confluence databases to spreadsheets to count them. Insert the Database chart macro, find a database by name and choose a field to group by, and the page shows how many entries fall in each group, or the sum of a number field, as a table, a bar chart or a pie chart. Each viewer's chart is read with their own access when they open the page.

[Website](https://srcplugins.com/plugins/atlassian/database-charts-for-confluence/)

## Features

- **A database's entries, grouped on a page.** Insert **Database chart** in the editor (type `/`) and type part of a database's name under **Find a database**: the matching databases you can view are listed below it with their spaces, and choosing one loads its fields. Each word you type matches a word of the name, whole or by its start, in any order. Up to 20 matches are listed, found from the first 5 words you type (common words such as "the" and "of" aside); when there are more, the settings say "More databases match than the ones listed. Type more of the name to narrow them, or paste the database's link or ID." You can also paste a link to the database or its ID under **Or paste the database's link or ID** and select **Load fields**. Choose a field under **Group by** and a **Measure**: **Count of entries**, or **Sum of** one of the database's number fields. The chart shows each group's count or sum, the number of entries read and, for a sum, the total. Problems in the settings, such as a link that isn't a database's, are announced to screen readers as they appear.
- **Table, bar chart or pie chart.** Under **Display**: a **Table** lists up to 50 groups in the field's order, then **All entries**; with more than 50 groups it keeps the 50 largest and adds the rest together as one "Other" row. A **Bar chart** draws up to 20 bars and a **Pie chart** up to 10 slices, keeping the largest groups and adding the smaller ones together as "Other". Largest means furthest from zero, so a large negative sum keeps its place. A pie chart draws only positive values, and says "No group has a positive total to draw." when none is. Under a bar or pie chart the values it draws are written out, such as "Open: 75 · Done: 75", so screen readers and anyone wanting exact numbers have them; groups a pie can't draw are listed after them. Groups that share a label are numbered, such as "Done (2)". The heading is the **Title (optional)** you enter, or the database's name.
- **Groups in the field's own order.**
  - Select fields: the field's option order, then any option no longer on the field. An entry with several options counts once in each of them, and once in the number of entries.
  - Checkbox fields: Yes, then No. An unset checkbox counts as No.
  - Date fields: by month (`2026-12`), oldest first.
  - Text fields: the whole text, highest count or sum first. Labels longer than 100 characters are shortened.
  - Entries without a value form one "(empty)" group, listed last. A table keeps it even when there are more than 50 groups; a bar or pie chart can add it to "Other", as any smaller group.
- **Filters.** Select **Add filter** to count only entries with a select field set to one of its options, or a checkbox field set to Yes or No. Up to 3 filters, each on a different field; an entry must match every filter. **Save** asks for a value for each filter you added, such as "Choose a value for filter 2, or remove it."
- **Read when viewed.** The chart reads the database each time the page is viewed, as the viewer, up to 5,000 entries. It stops at 5,000 entries, or after 15 seconds of reading when Confluence is slow, and then says how many it shows, such as "Showing the first 5,000 entries." When Confluence doesn't answer in time at all, the chart says "Confluence is taking too long to answer. Try again." Confluence itself returns no entries of a database holding more than 1 MB of content (a few thousand short entries), and the chart then says "This database is too large for Confluence to return its entries." The app reads up to 1,000 of a database's fields, and for a database with more the chart and the settings say "This database has more fields than this app can read. It reads up to 1,000." Sums are added exactly and then rounded to two decimals, a half rounded away from zero, and numbers show in your Confluence language. A number holds about 15 digits, so a sum in the tens of trillions or more can be off in its last digits.

The databases API this app reads is experimental in Confluence, so Atlassian may change it. Databases in personal spaces aren't supported yet, and the macro isn't supported for guests and anonymous viewers.

Rovo: not applicable. The app adds no Rovo agents or actions.

For usage, messages and troubleshooting, see the [website documentation](https://srcplugins.com/plugins/atlassian/database-charts-for-confluence/).

## Changes to Confluence

- **Installation:** adds the **Database chart** macro to the editor.
- **Uninstallation:** pages keep the macro and its settings in their content.

The app never changes pages, spaces or databases. The macro's settings are saved in the page by Confluence when someone edits the macro.

## Permissions

| Scope | Purpose |
| --- | --- |
| `read:database:confluence` | Read the chosen database's name, fields and entries as the person viewing or editing the page. |
| `search:confluence` | Find databases by name in the macro's settings, as the person editing the page: only databases they can view are listed. |

Every request runs as the current user, so a chart counts only entries its viewer can read. Seeing the chart needs **View** on the page and access to the database; a viewer without access to the database sees "This database isn't available to you. It may be restricted, archived or deleted." instead. A database restricted to some people shows its chart to them and the unavailable message to everyone else on the same page. A new database is shown as unavailable until someone has opened it in Confluence, and for a few minutes after: until then Confluence's databases API answers as if it doesn't exist.

## Data

The app reads a database's name, fields and entries when a page with the macro is viewed or the macro is edited, and searches database names while the editor types in **Find a database**. The page gets only the groups and totals, the number of entries read, the database's name and the names of the grouped and summed fields. The macro's settings get the database's name, field names and option labels, and, from a search, the names of up to 20 databases and of their spaces. The app stores nothing: the macro's settings (the database ID, the IDs of the grouped, summed and filtered fields and options, the display and the title) are saved in the page as the macro's parameters, with the page's versions. Nothing leaves Atlassian, and the app logs no database content.

## Support

For questions, bug reports, or feature requests, email **support@srcplugins.com** or open an issue on [**GitHub**](https://github.com/srcplugins/atlassian-confluence-database-charts/issues).

## License

Licensed under the [Apache License 2.0](LICENSE.md).

Third-party components and licenses are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
