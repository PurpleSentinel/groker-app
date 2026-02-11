# Changelog

## v1.2.2
- Renamed backend folder to groker-server and updated dev scripts.
- Updated npm script name to dev:groker-server.

## v1.2.1
- Updated browser tab title to Groker - Log Pattern Studio.
- UI version bumped to 1.2.1.

## v1.2.0
- Debugger layout merged into a single column with Match Breakdown under Custom Patterns.
- Added pattern groups from file-based pattern libraries.
- Improved AWS S3 access log parsing to tolerate optional trailing fields.

## v1.0.1
- Fixed GROK pattern expansion for nested AWS patterns with ECS field names.
- Added optional trailing fields to S3 access log parsing.
- Normalized pattern loading from files with group-based sub-tabs.

## v1.0.0
- Sidebar navigation with Debugger, Pattern Library, and About.
- Pattern Library grouped by pattern files with sub-tabs.
- Pattern source viewer and clickable pattern list.
- Custom patterns support and debug diagnostics panel.
- Named captures table with typed parsing and character counts.
