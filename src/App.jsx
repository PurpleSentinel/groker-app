import React, { useEffect, useMemo, useState } from 'react';
import pkg from '../package.json';
import changelogText from './CHANGELOG.md?raw';

const API = '/api';

const SAMPLES = [
  {
    label: 'Auth Service',
    line: '2026-02-10T15:32:12Z INFO auth user=jdoe ip=192.168.1.10 latency=12.5ms',
    pattern: '%{TIMESTAMP_ISO8601:ts} %{LOGLEVEL:level} %{WORD:service} user=%{WORD:user} ip=%{IP:ip} latency=%{NUMBER:latency:float}ms'
  },
  {
    label: 'Request Summary',
    line: 'client=10.0.1.55 method=GET path=/api/health status=200 bytes=154',
    pattern: 'client=%{IP:client} method=%{WORD:method} path=%{PATH:path} status=%{INT:status:int} bytes=%{INT:bytes:int}'
  },
  {
    label: 'Identity',
    line: 'id=123e4567-e89b-12d3-a456-426614174000 email=dev@example.com status=ERROR',
    pattern: 'id=%{UUID:id} email=%{EMAILADDRESS:email} status=%{LOGLEVEL:level}'
  }
];

export default function App() {
  const [line, setLine] = useState(SAMPLES[0].line);
  const [pattern, setPattern] = useState(SAMPLES[0].pattern);
  const [customPatterns, setCustomPatterns] = useState('');
  const [result, setResult] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [patterns, setPatterns] = useState([]);
  const [patternGroups, setPatternGroups] = useState([]);
  const [filter, setFilter] = useState('');
  const [activeTab, setActiveTab] = useState('debugger');
  const [serverVersion, setServerVersion] = useState(pkg.version);
  const [selectedPattern, setSelectedPattern] = useState(null);
  const [selectedSource, setSelectedSource] = useState('');
  const [patternLoading, setPatternLoading] = useState(false);
  const [showChangelog, setShowChangelog] = useState(false);
  const [changelog] = useState(changelogText || '');

  useEffect(() => {
    let active = true;
    async function loadPatterns() {
      try {
        const res = await fetch(`${API}/grok/patterns`);
        const data = await res.json();
        if (res.ok && active) {
          setPatterns(data.patterns || []);
          setPatternGroups(data.groups || []);
        }
      } catch (err) {
        // ignore
      }
    }
    loadPatterns();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    async function loadVersion() {
      try {
        const res = await fetch(`${API}/version`);
        const data = await res.json();
        if (res.ok && active) setServerVersion(data.serverVersion || '—');
      } catch (err) {
        // ignore
      }
    }
    loadVersion();
    return () => {
      active = false;
    };
  }, []);


  const filteredPatterns = useMemo(() => {
    const term = filter.trim().toLowerCase();
    if (!term) return patternGroups;
    return patternGroups
      .map((group) => ({
        ...group,
        patterns: group.patterns.filter((name) => name.toLowerCase().includes(term))
      }))
      .filter((group) => group.patterns.length);
  }, [patternGroups, filter]);

  const [activeGroup, setActiveGroup] = useState('All');
  const groupTabs = useMemo(() => {
    const names = patternGroups.map((group) => group.name);
    return ['All', ...names];
  }, [patternGroups]);

  const visibleGroups = useMemo(() => {
    if (activeGroup === 'All') return filteredPatterns;
    return filteredPatterns.filter((group) => group.name === activeGroup);
  }, [filteredPatterns, activeGroup]);

  async function loadPatternSource(name) {
    setPatternLoading(true);
    try {
      const res = await fetch(`${API}/grok/patterns/${encodeURIComponent(name)}`);
      const data = await res.json();
      if (res.ok) {
        setSelectedPattern(data.name);
        setSelectedSource(data.source || '');
      }
    } catch (err) {
      // ignore
    } finally {
      setPatternLoading(false);
    }
  }

  async function runMatch() {
    setLoading(true);
    setError('');
    setResult(null);
    try {
      const res = await fetch(`${API}/grok`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ line, pattern, customPatterns })
      });
      const data = await res.json();
      if (!res.ok) {
        setError((data.errors || []).join(' ') || 'Failed to run match');
        setResult(data);
      } else {
        if (!data.ok) {
          setError((data.errors || []).join(' ') || 'No match');
        }
        setResult(data);
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  function applySample(sample) {
    setLine(sample.line);
    setPattern(sample.pattern);
    setResult(null);
    setError('');
  }

  return (
    <div className="page">
      <div className="layout">
        <aside className="sidebar">
          <div>
            <p className="eyebrow">Grok Debugger</p>
            <h1>Log pattern studio</h1>
            <p className="subhead">
              Match log lines with GROK expressions and inspect typed captures.
            </p>
          </div>
          <div className="nav">
            <button
              type="button"
              className={`tab ${activeTab === 'debugger' ? 'active' : ''}`}
              onClick={() => setActiveTab('debugger')}
            >
              Debugger
            </button>
            <button
              type="button"
              className={`tab ${activeTab === 'library' ? 'active' : ''}`}
              onClick={() => setActiveTab('library')}
            >
              Pattern Library
            </button>
            <button
              type="button"
              className={`tab ${activeTab === 'about' ? 'active' : ''}`}
              onClick={() => setActiveTab('about')}
            >
              About
            </button>
          </div>
          <div className="status-card">
            <div>
              <p className="label">Status</p>
              <p className="value">{loading ? 'Running' : 'Idle'}</p>
            </div>
            <div>
              <p className="label">Patterns</p>
              <p className="value">{patterns.length}</p>
            </div>
          </div>
          <div className="version-note">
            Client v{pkg.version} · Server v{serverVersion}
          </div>
        </aside>

        <main className="content">
        {activeTab === 'debugger' && (
          <section className="panel grid single">
        <div className="actions full-span top-actions">
          <button onClick={runMatch} disabled={loading}>
            {loading ? 'Matching…' : 'Run Match'}
          </button>
          <div className="sample-row">
            <span>Samples:</span>
            {SAMPLES.map((sample) => (
              <button
                key={sample.label}
                className="ghost"
                type="button"
                onClick={() => applySample(sample)}
              >
                {sample.label}
              </button>
            ))}
          </div>
        </div>
        <div className="top-pair full-span">
          <div className="field">
            <label>Log line</label>
            <textarea
              rows="4"
              value={line}
              onChange={(e) => setLine(e.target.value)}
              placeholder="Paste a single log line to inspect."
            />
          </div>
          <div className="field">
            <label>Grok expression</label>
            <textarea
              rows="4"
              value={pattern}
              onChange={(e) => setPattern(e.target.value)}
              placeholder="Example: %{TIMESTAMP_ISO8601:ts} %{LOGLEVEL:level} %{WORD:service}"
            />
          </div>
        </div>
        <div className="stack results-column full-span">
          <div className="field">
            <label>Custom patterns (NAME=REGEX per line)</label>
            <textarea
              rows="5"
              value={customPatterns}
              onChange={(e) => setCustomPatterns(e.target.value)}
              placeholder="MYWORD=[A-Z]+&#10;MYPAIR=%{WORD:key}=%{WORD:val}"
            />
          </div>
          {error && <div className="error">{error}</div>}

          <div className="results">
            <h2>Match Breakdown</h2>
            {!result && <p className="muted">Run a match to see captures and compiled regex output.</p>}

            {result && (
              <div className="result-stack">
                <div className="result-card">
                  <p className="label">Compiled Regex</p>
                  <code>{result.regex || '—'}</code>
                </div>
                <div className="result-card">
                  <p className="label">Used Patterns</p>
                  <div className="pill-row">
                    {(result.usedPatterns || []).length
                      ? result.usedPatterns.map((name) => (
                        <span key={name} className="pill">{name}</span>
                      ))
                      : <span className="muted">None</span>}
                  </div>
                </div>
                <div className="result-card">
                  <p className="label">Full Match</p>
                  <code>{result.fullMatch || 'No match found'}</code>
                </div>
                <div className="result-card">
                  <p className="label">Named Captures</p>
                  {(result.groups || []).length ? (
                    <div className="table">
                      <div className="row header">
                        <span>Name</span>
                        <span>Value</span>
                        <span>Type</span>
                        <span>Parsed</span>
                        <span>Chars</span>
                      </div>
                      {result.groups.map((group) => (
                        <div className="row" key={group.name}>
                          <span className="mono">{group.name}</span>
                          <span className="mono">{group.value}</span>
                          <span>{group.type || 'string'}</span>
                          <span className="mono">{group.parsed ?? '—'}</span>
                          <span className="mono">{group.length ?? 0}</span>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="muted">No named captures returned.</p>
                  )}
                </div>
                {result.debug && (
                  <div className="result-card">
                    <p className="label">Debug</p>
                    <div className="debug-grid">
                      <div>
                        <p className="muted">Raw length</p>
                        <code>{result.debug.rawLength}</code>
                      </div>
                      <div>
                        <p className="muted">Normalized length</p>
                        <code>{result.debug.normalizedLength}</code>
                      </div>
                      <div>
                        <p className="muted">Regex flags</p>
                        <code>{result.debug.regexFlags || '—'}</code>
                      </div>
                      <div>
                        <p className="muted">Regex test (normalized)</p>
                        <code>{String(result.debug.testNormalized)}</code>
                      </div>
                      <div>
                        <p className="muted">Normalized line</p>
                        <code>{result.debug.normalizedLine}</code>
                      </div>
                      <div>
                        <p className="muted">Regex source</p>
                        <code>{result.debug.regexSource || '—'}</code>
                      </div>
                      <div>
                        <p className="muted">Regex source codes</p>
                        <code>{JSON.stringify(result.debug.regexSourceCodes)}</code>
                      </div>
                      <div>
                        <p className="muted">Fallback test (no flags)</p>
                        <code>{String(result.debug.fallbackTests?.noFlags)}</code>
                      </div>
                      <div>
                        <p className="muted">Fallback test (flags)</p>
                        <code>{String(result.debug.fallbackTests?.flags)}</code>
                      </div>
                      <div>
                        <p className="muted">Raw codes</p>
                        <code>{JSON.stringify(result.debug.rawCodes)}</code>
                      </div>
                      <div>
                        <p className="muted">Normalized codes</p>
                        <code>{JSON.stringify(result.debug.normalizedCodes)}</code>
                      </div>
                    </div>
                  </div>
                )}
                {(result.errors || []).length > 0 && (
                  <div className="result-card error-card">
                    <p className="label">Errors</p>
                    <ul>
                      {result.errors.map((item, index) => (
                        <li key={`${item}-${index}`}>{item}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

          </section>
        )}

        {activeTab === 'library' && (
        <section className="panel">
          <div className="patterns-header">
            <div>
              <h2>Pattern Library</h2>
              <p className="muted">Available Grok patterns that the backend recognizes.</p>
            </div>
            <input
              className="filter"
              placeholder="Filter patterns"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
            />
          </div>
          <div className="subtabs">
            {groupTabs.map((name) => (
              <button
                key={name}
                type="button"
                className={`subtab ${activeGroup === name ? 'active' : ''}`}
                onClick={() => setActiveGroup(name)}
              >
                {name}
              </button>
            ))}
          </div>
          <div className="pattern-groups">
            {visibleGroups.map((group) => (
              <div key={group.name} className="pattern-group">
                <p className="group-title">{group.name}</p>
                <div className="pattern-grid">
                  {group.patterns.map((name) => (
                    <button
                      key={name}
                      type="button"
                      className={`pill ${selectedPattern === name ? 'active' : ''}`}
                      onClick={() => loadPatternSource(name)}
                    >
                      {name}
                    </button>
                  ))}
                </div>
              </div>
            ))}
            {!filteredPatterns.length && <p className="muted">No patterns match that filter.</p>}
          </div>
          <div className="pattern-source">
            <div className="pattern-source-header">
              <p className="label">Pattern Source</p>
              <span className="muted">{selectedPattern || 'Select a pattern'}</span>
            </div>
            <code>{patternLoading ? 'Loading…' : (selectedSource || '—')}</code>
          </div>
        </section>
        )}

        {activeTab === 'about' && (
        <section className="panel">
          <div className="about">
            <div className="about-head">
              <h2>About This GROK Debugger</h2>
              <button
                type="button"
                className="ghost"
                onClick={() => setShowChangelog((prev) => !prev)}
              >
                {showChangelog ? 'Hide Changelog' : 'Change Log'}
              </button>
            </div>
            <p className="muted">
              This application is a full‑stack GROK expression debugger designed for rapid
              log parsing, pattern exploration, and capture inspection. It runs locally and
              returns transparent match diagnostics to help you iterate quickly.
            </p>

            {showChangelog && (
              <div className="changelog">
                <h3>Change Log</h3>
                <pre className="changelog-text">
                  {changelog || 'No changelog available.'}
                </pre>
              </div>
            )}

            <div className="about-section">
              <h3>1. Log Line Input</h3>
              <p>
                Paste a single log line into the Log Line field. The matcher normalizes the
                input (removes invisible characters and trims whitespace) before evaluation.
              </p>
            </div>

            <div className="about-section">
              <h3>2. GROK Expression</h3>
              <p>
                Write GROK patterns using the standard syntax: <code>{'%{PATTERN:field[:type]}'}</code>.
                Types support <code>int</code>, <code>float</code>, and <code>bool</code>.
                Compiled regex output is shown for transparency.
              </p>
            </div>

            <div className="about-section">
              <h3>3. Custom Patterns</h3>
              <p>
                Define inline patterns using <code>NAME=REGEX</code> (one per line). These are
                merged with the built‑in library for the current match run.
              </p>
            </div>

            <div className="about-section">
              <h3>4. Match Breakdown</h3>
              <p>
                The results panel shows:
              </p>
              <ul>
                <li>Compiled regex used for matching.</li>
                <li>All GROK patterns referenced.</li>
                <li>Full match output or “No match”.</li>
                <li>Named captures with value, type, parsed output, and character count.</li>
              </ul>
            </div>

            <div className="about-section">
              <h3>5. Debug Diagnostics</h3>
              <p>
                A debug block shows raw and normalized character codes, regex flags, and
                test results. This helps detect hidden characters or escaping issues.
              </p>
            </div>

            <div className="about-section">
              <h3>6. Pattern Library</h3>
              <p>
                The Pattern Library is sourced from pattern files on disk. Each file becomes
                a subgroup (sub‑tab). Clicking a pattern shows its source definition.
              </p>
            </div>

            <div className="about-section">
              <h3>7. Versions</h3>
              <p>
                The sidebar displays both client and server versions so you can verify that
                the UI and backend are running the same build.
              </p>
            </div>
          </div>
        </section>
        )}
        </main>
      </div>
    </div>
  );
}
