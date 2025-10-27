import React, { useEffect, useState } from 'react';
import confetti from 'canvas-confetti';

// Environment variables provided by Vite
const CLIENT_ID = import.meta.env.VITE_GOOGLE_CLIENT_ID || '';
const FOLDER_ID = import.meta.env.VITE_DRIVE_FOLDER_ID || '';

export default function App() {
  const [gToken, setGToken] = useState(() => localStorage.getItem('dratlas.gToken') || null);
  const [files, setFiles] = useState([]);
  const [selectedFileId, setSelectedFileId] = useState(() => localStorage.getItem('dratlas.selectedFileId') || '');
  const [questions, setQuestions] = useState([]);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [answers, setAnswers] = useState({});
  const [loadingFiles, setLoadingFiles] = useState(false);
  const [loadingQuiz, setLoadingQuiz] = useState(false);
  const [error, setError] = useState('');
  const [tokenClient, setTokenClient] = useState(null);

  // Initialize Google OAuth2 client
  useEffect(() => {
    if (!CLIENT_ID) return;
    if (window.google && !tokenClient) {
      const tc = window.google.accounts.oauth2.initTokenClient({
        client_id: CLIENT_ID,
        scope: 'https://www.googleapis.com/auth/drive.readonly',
        callback: (tokenResponse) => {
          if (tokenResponse.error) {
            setError(tokenResponse.error_description || 'Failed to sign in.');
            return;
          }
          const accessToken = tokenResponse.access_token;
          console.log('✅ Access token received');
          setGToken(accessToken);
          localStorage.setItem('dratlas.gToken', accessToken);
        },
      });
      setTokenClient(tc);
    }
  }, [tokenClient, CLIENT_ID]);

  // Load Drive files
  useEffect(() => {
    if (!gToken || !FOLDER_ID) return;
    window.gapi.load('client', async () => {
      try {
        await window.gapi.client.init({
          discoveryDocs: ['https://www.googleapis.com/discovery/v1/apis/drive/v3/rest'],
        });
        window.gapi.client.setToken({ access_token: gToken });
        await loadFilesFromFolder();
      } catch (err) {
        console.error('❌ GAPI init failed:', err);
        setError('Failed to initialize Google API');
      }
    });
  }, [gToken, FOLDER_ID]);

  const requestAccessToken = () => {
    if (tokenClient) tokenClient.requestAccessToken({ prompt: '' });
  };

  const signOut = () => {
    setGToken(null);
    localStorage.removeItem('dratlas.gToken');
    setFiles([]);
    setSelectedFileId('');
    localStorage.removeItem('dratlas.selectedFileId');
    setQuestions([]);
    setCurrentIndex(0);
    setAnswers({});
  };

  const loadFilesFromFolder = async () => {
    if (!FOLDER_ID) return;
    setLoadingFiles(true);
    setError('');
    try {
      const response = await window.gapi.client.drive.files.list({
        q: `'${FOLDER_ID}' in parents and mimeType='application/json'`,
        fields: 'files(id, name)',
        pageSize: 100,
      });
      const fetchedFiles = response.result.files || [];
      setFiles(fetchedFiles);

      if (selectedFileId && fetchedFiles.some((f) => f.id === selectedFileId)) {
        loadQuiz(selectedFileId);
      } else {
        setSelectedFileId('');
        localStorage.removeItem('dratlas.selectedFileId');
        setQuestions([]);
        setCurrentIndex(0);
        setAnswers({});
      }
    } catch (err) {
      console.error('❌ Drive list error:', err);
      if (err.status === 401 || err.status === 403) requestAccessToken();
      else setError('Failed to list files: ' + (err.message || JSON.stringify(err)));
    } finally {
      setLoadingFiles(false);
    }
  };

  // ✅ UNIVERSAL LOADQUIZ FUNCTION
  const loadQuiz = async (fileId) => {
    if (!fileId) return;
    setLoadingQuiz(true);
    setError('');

    try {
      console.log('📘 Loading quiz file via fetch:', fileId);
      const res = await fetch(
        `https://www.googleapis.com/drive/v3/files/${fileId}?alt=media`,
        {
          headers: { Authorization: `Bearer ${gToken}` },
        }
      );

      if (!res.ok) throw new Error(`Drive fetch failed: ${res.status} ${res.statusText}`);

      const data = await res.json();
      console.log('✅ File data:', data);

      // ---- UNIVERSAL NORMALIZATION ----
      let items = [];

      if (Array.isArray(data)) items = data;
      else if (Array.isArray(data.questions)) items = data.questions;
      else if (Array.isArray(data.items)) items = data.items;
      else if (Array.isArray(data.data)) items = data.data;
      else if (typeof data === 'object') items = Object.values(data);
      else throw new Error('Unrecognized quiz format');

      const normalized = items.map((q, i) => {
        const stem =
          q.stem || q.question || q.qtext || q.prompt || `Question ${i + 1}`;
        const optionsRaw =
          q.options || q.choices || q.answers || q.answerOptions || [];
        const answer =
          q.answer || q.correct || q.correctAnswer || q.key || 'A';
        const rationales = q.rationales || q.explanations || {};

        // Normalize options to {A: '...', B: '...'}
        let options = {};
        if (Array.isArray(optionsRaw)) {
          optionsRaw.forEach((opt, j) => {
            const key = String.fromCharCode(65 + j);
            options[key] = opt;
          });
        } else if (typeof optionsRaw === 'object') {
          options = optionsRaw;
        }

        // Normalize rationales
        let ratObj = {};
        if (Array.isArray(rationales)) {
          Object.keys(options).forEach((key, idx) => {
            ratObj[key] = rationales[idx] || '';
          });
        } else if (typeof rationales === 'object') {
          ratObj = rationales;
        }

        return { stem, options, answer, rationales: ratObj };
      });

      console.log('✅ Normalized quiz:', normalized.slice(0, 3));

      setQuestions(normalized);
      setSelectedFileId(fileId);
      localStorage.setItem('dratlas.selectedFileId', fileId);
      setCurrentIndex(0);
      setAnswers({});
    } catch (err) {
      console.error('❌ Load quiz error:', err);
      if (String(err).includes('401') || String(err).includes('403')) {
        requestAccessToken();
      } else {
        setError('Failed to load quiz: ' + err.message);
      }
    } finally {
      setLoadingQuiz(false);
    }
  };

  const handleOptionClick = (optionKey) => {
    if (!questions.length) return;
    const q = questions[currentIndex];
    if (answers[currentIndex]) return;

    const correctKey = q.answer;
    const newAnswers = { ...answers };
    newAnswers[currentIndex] = { selected: optionKey, correct: correctKey };
    setAnswers(newAnswers);

    if (optionKey === correctKey) {
      confetti({ particleCount: 80, spread: 70, origin: { y: 0.3 } });
    }
  };

  const handleNext = () => {
    if (currentIndex < questions.length - 1) setCurrentIndex(currentIndex + 1);
  };

  const totalQuestions = questions.length;
  const correctCount = Object.values(answers).filter(
    (ans) => ans.selected === ans.correct
  ).length;
  const accuracy = totalQuestions ? (correctCount / totalQuestions) * 100 : 0;
  let progressColor = '#ef4444';
  if (accuracy >= 80) progressColor = '#10b981';
  else if (accuracy >= 70) progressColor = '#f59e0b';
  const progressPercent = totalQuestions
    ? ((currentIndex + 1) / totalQuestions) * 100
    : 0;

  const renderOptions = (q, index) => {
    const opts = q.options || {};
    return Object.keys(opts).map((key) => {
      const text = opts[key];
      const answeredInfo = answers[index];
      let optionClass = 'option';
      let mark = '';
      if (answeredInfo) {
        if (key === answeredInfo.selected) {
          optionClass += key === answeredInfo.correct ? ' correct' : ' wrong';
          mark = key === answeredInfo.correct ? '✔' : '✖';
        }
      }
      return (
        <div key={key} className={optionClass} onClick={() => handleOptionClick(key)}>
          <div>
            <strong>{key}.</strong> {text}
          </div>
          {mark && <div className="mark">{mark}</div>}
          {answers[index] && (
            <div className="rationale">
              {q.rationales && q.rationales[key] ? q.rationales[key] : ''}
            </div>
          )}
        </div>
      );
    });
  };

  return (
    <div style={{ padding: '1.5rem', maxWidth: '800px', margin: '0 auto' }}>
      <h1 style={{ fontSize: '1.875rem', fontWeight: '700' }}>Dr. Atlas Practice Qs</h1>

      <div className="controls" style={{ marginTop: '1rem' }}>
        {!gToken ? (
          <button className="button button-primary" onClick={requestAccessToken}>
            Sign in with Google
          </button>
        ) : (
          <button className="button button-secondary" onClick={signOut}>
            Sign out
          </button>
        )}

        {gToken && (
          <select
            className="dropdown"
            value={selectedFileId}
            onChange={(e) => loadQuiz(e.target.value)}
            disabled={loadingFiles}
          >
            <option value="" disabled>
              {loadingFiles
                ? 'Loading quizzes…'
                : files.length
                ? 'Select a quiz'
                : 'No quizzes found'}
            </option>
            {files.map((file) => (
              <option key={file.id} value={file.id}>
                {file.name}
              </option>
            ))}
          </select>
        )}
      </div>

      {error && (
        <div
          style={{
            marginTop: '1rem',
            padding: '0.75rem 1rem',
            backgroundColor: '#fee2e2',
            color: '#b91c1c',
            borderRadius: '0.375rem',
          }}
        >
          {error}
        </div>
      )}

      {loadingQuiz ? (
        <p style={{ marginTop: '2rem' }}>Loading quiz…</p>
      ) : questions.length ? (
        <div className="question-container">
          <div className="progress-bar-container">
            <div
              className="progress-bar"
              style={{
                width: `${progressPercent}%`,
                backgroundColor: progressColor,
              }}
            ></div>
          </div>
          <h2 style={{ marginTop: '1rem', fontSize: '1.25rem' }}>
            Question {currentIndex + 1} / {totalQuestions}
          </h2>
          <p style={{ marginTop: '0.5rem', lineHeight: '1.6' }}>
            {questions[currentIndex].stem}
          </p>
          <div style={{ marginTop: '1rem' }}>
            {renderOptions(questions[currentIndex], currentIndex)}
          </div>
          <div style={{ marginTop: '1.5rem' }}>
            {currentIndex < questions.length - 1 && (
              <button
                className="button button-primary"
                onClick={handleNext}
                disabled={!answers[currentIndex]}
              >
                Next
              </button>
            )}
            {currentIndex === questions.length - 1 && answers[currentIndex] && (
              <p style={{ marginTop: '1rem', fontWeight: '500' }}>
                You answered {correctCount} out of {totalQuestions} correctly.
              </p>
            )}
          </div>
        </div>
      ) : selectedFileId && !loadingQuiz ? (
        <p style={{ marginTop: '2rem' }}>No questions found in this quiz.</p>
      ) : null}
    </div>
  );
}
