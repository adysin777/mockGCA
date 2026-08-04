import { useEffect, useState } from 'react';
import { api, type Health } from './api';
import { match, navigate, useRoute } from './router';
import { Home } from './screens/Home';
import { Exam } from './screens/Exam';
import { Report } from './screens/Report';
import { Bank } from './screens/Bank';

export function App() {
  const route = useRoute();
  const [health, setHealth] = useState<Health | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api
      .health()
      .then(setHealth)
      .catch((err: Error) => setError(err.message));
  }, []);

  const examParams = match(route, '/exam/:id');
  const reportParams = match(route, '/report/:id');
  // The exam screen owns the full viewport, so it renders without the chrome.
  const isExam = examParams !== null;

  return (
    <div className="app">
      {!isExam && (
        <header className="topbar">
          <a className="brand" href="#/" onClick={() => navigate('/')}>
            mock<span>GCA</span>
          </a>
          <nav className="row" style={{ gap: '0.25rem' }}>
            <button className="ghost small" onClick={() => navigate('/')}>
              Home
            </button>
            <button className="ghost small" onClick={() => navigate('/bank')}>
              Question bank
            </button>
          </nav>
          <div className="spacer" />
          {health && (
            <span className="faint" style={{ fontSize: 12 }}>
              v{health.version} · {health.questionCount} questions ·{' '}
              {health.languages.map((l) => l.id).join(', ') || 'no runtimes'}
            </span>
          )}
        </header>
      )}

      {error && !isExam && (
        <div className="page">
          <div className="banner err">Could not reach the mockGCA server: {error}</div>
        </div>
      )}

      {examParams ? (
        <Exam examId={examParams[0]!} />
      ) : reportParams ? (
        <Report examId={reportParams[0]!} />
      ) : route.startsWith('/bank') ? (
        <Bank />
      ) : (
        <Home health={health} />
      )}
    </div>
  );
}
