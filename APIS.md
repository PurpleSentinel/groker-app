# Groker-App API Reference

Base URL (dev): `http://localhost:3001`

All endpoints return JSON unless otherwise noted.

---

## Health

### GET `/api/health`

**Purpose**: Basic server health and runtime metadata.

**Response**
```json
{
  "ok": true,
  "dataDir": "/home/mrsqr/codex/groker-app/data",
  "jobsFile": "/home/mrsqr/codex/groker-app/data/jobs.json",
  "jobsCount": 0
}
```

---

## Version

### GET `/api/version`

**Purpose**: Return the backend version number.

**Response**
```json
{
  "ok": true,
  "serverVersion": "1.2.2"
}
```

---

## Changelog

### GET `/api/changelog`

**Purpose**: Return the changelog as plain text.

**Response (text/plain)**
```
# Changelog

## v1.2.2
- Renamed backend folder to groker-server and updated dev scripts.
- Updated npm script name to dev:groker-server.
```

---

## Grok Debugger

### POST `/api/grok`

**Purpose**: Evaluate a Grok expression against a log line.

**Request**
```json
{
  "pattern": "%{IP:client} %{WORD:method}",
  "line": "10.0.0.1 GET",
  "customPatterns": "MYWORD=[A-Z]+"
}
```

**Response (match)**
```json
{
  "ok": true,
  "errors": [],
  "regex": "^(?<client>...)(?<method>...)$",
  "usedPatterns": ["IP", "WORD"],
  "fullMatch": "10.0.0.1 GET",
  "groups": [
    {
      "name": "client",
      "value": "10.0.0.1",
      "type": null,
      "parsed": "10.0.0.1",
      "length": 8
    },
    {
      "name": "method",
      "value": "GET",
      "type": null,
      "parsed": "GET",
      "length": 3
    }
  ],
  "debug": {
    "rawLength": 12,
    "normalizedLength": 12,
    "rawCodes": [49,48,46,48,46,48,46,49,32,71,69,84],
    "normalizedCodes": [49,48,46,48,46,48,46,49,32,71,69,84],
    "regexSource": "^(?<client>...)(?<method>...)$",
    "regexFlags": "su",
    "normalizedLine": "10.0.0.1 GET"
  }
}
```

**Response (no match)**
```json
{
  "ok": false,
  "errors": ["No match"],
  "regex": "^...$",
  "usedPatterns": ["IP", "WORD"],
  "groups": [],
  "fullMatch": null,
  "debug": {
    "rawLength": 12,
    "normalizedLength": 12,
    "rawCodes": [49,48,46,48,46,48,46,49,32,71,69,84],
    "normalizedCodes": [49,48,46,48,46,48,46,49,32,71,69,84],
    "regexSource": "^...$",
    "regexFlags": "su",
    "normalizedLine": "10.0.0.1 GET"
  }
}
```

---

## Grok Pattern Library

### GET `/api/grok/patterns`

**Purpose**: Return all available Grok patterns and their grouping.

**Response**
```json
{
  "patterns": ["WORD", "IP", "S3_ACCESS_LOG"],
  "groups": [
    {
      "name": "Core",
      "patterns": ["WORD", "IP", "LOGLEVEL"]
    },
    {
      "name": "AWS",
      "patterns": ["S3_ACCESS_LOG", "S3_REQUEST_LINE"]
    }
  ]
}
```

### GET `/api/grok/patterns/:name`

**Purpose**: Return a single pattern source definition.

**Response**
```json
{
  "name": "S3_ACCESS_LOG",
  "source": "%{WORD:[aws][s3access][bucket_owner]} ..."
}
```

---

## Legacy Backup Endpoints (Unused by Groker UI)

These exist because the backend was originally derived from a backup app. They are not used
by the Groker frontend, but remain available:

- `GET /api/repos`
- `POST /api/jobs`
- `POST /api/plan`
- `GET /api/jobs/:id`
- `GET /api/jobs`
- `POST /api/jobs/:id/cancel`
- `GET /api/archives`
- `GET /api/archives/:name`
- `GET /api/credentials`

---

## Notes

- All API endpoints are local-only by default.
- `/api/grok` expands nested Grok patterns and supports ECS-style `[field][paths]`.
- Pattern groups are built from files in `/home/mrsqr/codex/groker-app/patterns`.
