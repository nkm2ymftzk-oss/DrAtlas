import React, { useEffect, useState } from 'react';
import confetti from 'canvas-confetti';

// Environment variables provided by Vite during build.  The user must set
// VITE_GOOGLE_CLIENT_ID in their deployment environment and optionally
// VITE_DRIVE_FOLDER_ID to the ID of their Google Drive folder containing
// quiz JSON files.  These values will be undefined during development if not
// supplied, so we provide a fallback empty string.
const CLIENT_ID = import.meta.env.VITE_GOOGLE_CLIENT_ID || '';
const FOLDER_ID = import.meta.env.VITE_DRIVE_FOLDER_ID || '';

export default function App() {
  // Access token obtained from the Google Identity Services token client.
  const [gToken, setGToken] = useState(
    () => localStorage.getItem('dratlas.gToken') || null,
  );
  // List of files retrieved from the specified Drive folder.  Each entry
  // contains an id and a name.
  const [files, setFiles] = useState([]);
  // Currently selected file ID.  Persisted in local storage so that the
  // selection survives page reloads.
  const [selectedFileId, setSelectedFileId] = useState(
    () => localStorage.getItem('dratlas.selectedFileId') || '',
  );
  // Array of question objects for the active quiz.  Each question should
  // include { id, stem, options, answer, rationales }.
  const [questions, setQuestions] = useState([]);
  // Current question index.
  const [currentIndex, setCurrentIndex] = useState(0);
  // Map of answers.  Each key is the question index and value is an object
  // { selected: optionKey, correct: answerKey }.  We use this to record the
  // user's choice and whether it was correct.
  const [answers, setAnswers] = useState({});
  // Loading and error states for user feedback.
  const [loadingFiles, setLoadingFiles] = useState(false);
  const [loadingQuiz, setLoadingQuiz] = useState(false);
  const [error, setError] = useState('');
  // Google Identity Services token client instance.  Stored in state so we
  // don't reinitialize it on every render.
  const [tokenClient, setTokenClient] = useState(null);

  // Initialize the Google Identity Services token client once the global
  // `google` object becomes available.  This effect runs whenever the
  // component mounts or CLIENT_ID changes.
  useEffect(() => {
    // Only attempt to set up the token client if a client ID is provided.
    if (!CLIENT_ID) return;
    // Wait until the GIS library loads and the `google` namespace exists.
    if (window.google && !tokenClient) {
      const tc = window.google.accounts.oauth2.initTokenClient({
        client_id: CLIENT_ID,
        scope: 'https://www.googleapis.com/auth/drive.readonly',
        callback: (tokenResponse) => {
          if (tokenResponse.error) {
            setError(tokenResponse.error_description || 'Failed to sign in.');
            return;
          }
          // Persist the access token in localStorage so that reloads don't
          // immediately require another sign-in.  Note: tokens expire after
          // one hour, so your app should gracefully handle token expiry by
          // prompting the user to sign in again when API calls fail.
          const accessToken = tokenResponse.access_token;
          setGToken(accessToken);
          localStorage.setItem('dratlas.gToken', accessToken);
        },
      });
      setTokenClient(tc);
    }
  }, [tokenClient, CLIENT_ID]);

  // Load the Google API client and fetch the list of quiz JSON files
  // whenever a valid access token becomes available.  This effect runs
  // whenever gToken or FOLDER_ID change.
  useEffect(() => {
    if (!gToken) return;
    if (!FOLDER_ID) {
      // Without a folder ID there is nothing to list.
      return;
    }
    // Load the gapi client library.  Once loaded, initialize it and set
    // the access token.  Then call the Drive API to list files.
    window.gapi.load('client', async () => {
      try {
        await window.gapi.client.init({
          discoveryDocs: [
            'https://www.googleapis.com/discovery/v1/apis/drive/v3/rest',
          ],
        });
        window.gapi.client.setToken({ access_token: gToken });
        await loadFilesFromFolder();
      } catch (err) {
        console.error(err);
        setError('Failed to initialize Google API');
      }
    });
  }, [gToken, FOLDER_ID]);

  // Function to request a new access token.  The token client prompts the
  // user to choose an account if none is currently active.  We call this
  // when the user clicks the sign-in button or when a 401/403 error is
  // received from the Drive API.
  const requestAccessToken = () => {
    if (!tokenClient) return;
    tokenClient.requestAccessToken({ prompt: '' });
  };

  // Sign the user out by clearing stored tokens and state.  There is no
  // explicit sign-out call for the token client; we simply forget the
  // access token and reload files once the user signs in again.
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

  // Load the list of files (JSON quiz banks) from the specified Drive
  // folder.  We filter by mime type 'application/json' because all quiz
  // banks should be JSON files.  The list is stored in the files state.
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
      // If there is a persisted selected file that still exists in the new list,
      // automatically load it.  Otherwise clear the selection.
      if (
        selectedFileId &&
        fetchedFiles.some((f) => f.id === selectedFileId)
      ) {
        loadQuiz(selectedFileId);
      } else {
        setSelectedFileId('');
        localStorage.removeItem('dratlas.selectedFileId');
        setQuestions([]);
        setCurrentIndex(0);
        setAnswers({});
      }
    } catch (err) {
      console.error(err);
      // If access is denied (e.g., expired token), prompt reauthentication.
      if (err.status === 401 || err.status === 403) {
        requestAccessToken();
      } else {
        setError('Failed to list files: ' + err.message);
      }
    } finally {
      setLoadingFiles(false);
    }
  };

  // Load a single quiz JSON file by its Drive file ID.  This function
  // downloads the file content using alt=media and parses it as JSON.
  const loadQuiz = async (fileId) => {
    if (!fileId) return;
    setLoadingQuiz(true);
    setError('');
    try {
      const res = await window.gapi.client.drive.files.get({
        fileId,
        alt: 'media',
      });
      // gapi returns the response body as a string.  Attempt to parse
      // either an array of questions or an object containing an `items` or
      // `questions` array.  Fallback to an empty array on failure.
      let data;
      try {
        data = JSON.parse(res.body);
      } catch (parseErr) {
        data = res.result;
      }
      let items;
      if (Array.isArray(data)) {
        items = data;
      } else if (Array.isArray(data.items)) {
        items = data.items;
      } else if (Array.isArray(data.questions)) {
        items = data.questions;
      } else {
        items = [];
      }
      // Normalize each question: ensure options exist as an object with
      // alphabetical keys, and rationales as an object.  This helps keep
      // rendering logic simple.
      const normalized = items.map((q, idx) => {
        const opts = q.options || {};
        // If options is an array, convert it to an object keyed by A, B, C…
        if (Array.isArray(opts)) {
          const obj = {};
          opts.forEach((opt, i) => {
            const key = String.fromCharCode(65 + i);
            obj[key] = opt;
          });
          q.options = obj;
        }
        // Rationales may be an array matching option order.
        if (Array.isArray(q.rationales)) {
          const ratObj = {};
          Object.keys(q.options).forEach((key, i) => {
            ratObj[key] = q.rationales[i] || '';
          });
          q.rationales = ratObj;
        }
        return q;
      });
      setQuestions(normalized);
      setSelectedFileId(fileId);
      localStorage.setItem('dratlas.selectedFileId', fileId);
      setCurrentIndex(0);
      setAnswers({});
    } catch (err) {
      console.error(err);
      if (err.status === 401 || err.status === 403) {
        requestAccessToken();
      } else {
        setError('Failed to load quiz: ' + err.message);
      }
    } finally {
      setLoadingQuiz(false);
    }
  };

  // Handle the user selecting an answer for the current question.  We
  // immediately mark the question as answered, update the score, and play
  // confetti if the selection is correct.  Rationales are shown under each
  // option after a selection is made.
  const handleOptionClick = (optionKey) => {
    if (!questions.length) return;
    const q = questions[currentIndex];
    // If this question is already answered, ignore further clicks.
    if (answers[currentIndex]) return;
    const correctKey = q.answer;
    const newAnswers = { ...answers };
    newAnswers[currentIndex] = { selected: optionKey, correct: correctKey };
    setAnswers(newAnswers);
    // Trigger confetti for correct answers.
    if (optionKey === correctKey) {
      confetti({
        particleCount: 80,
        spread: 70,
        origin: { y: 0.3 },
      });
    }
  };

  // Move to the next question.  If at the end of the quiz, simply reset
  // currentIndex to the start.  We don't auto-reset answers so users can
  // revisit results.
  const handleNext = () => {
    if (currentIndex < questions.length - 1) {
      setCurrentIndex(currentIndex + 1);
    }
  };

  // Compute the user's score and progress bar width.
  const totalQuestions = questions.length;
  const correctCount = Object.values(answers).filter(
    (ans) => ans.selected === ans.correct,
  ).length;
  const accuracy = totalQuestions ? (correctCount / totalQuestions) * 100 : 0;
  let progressColor = '#ef4444'; // red for <70
  if (accuracy >= 80) progressColor = '#10b981'; // green
  else if (accuracy >= 70) progressColor = '#f59e0b'; // amber
  const progressPercent = totalQuestions ? (currentIndex + 1) / totalQuestions * 100 : 0;

  // Render helpers.
  const renderOptions = (q, index) => {
    const opts = q.options || {};
    return Object.keys(opts).map((key) => {
      const text = opts[key];
      const answeredInfo = answers[index];
      let optionClass = 'option';
      let mark = '';
      if (answeredInfo) {
        if (key === answeredInfo.selected) {
          optionClass +=
            key === answeredInfo.correct ? ' correct' : ' wrong';
          mark = key === answeredInfo.correct ? '✔' : '✖';
        }
      }
      return (
        <div
          key={key}
          className={optionClass}
          onClick={() => handleOptionClick(key)}
        >
          <div>
            <strong>{key}.</strong> {text}
          </div>
          {mark && <div className="mark">{mark}</div>}
          {/* Show rationale after answering */}
          {answers[index] && (
            <div className="rationale">
              {q.rationales && q.rationales[key]
                ? q.rationales[key]
                : ''}
            </div>
          )}
        </div>
      );
    });
  };

  // Main component render.
  return (
    <div style={{ padding: '1.5rem', maxWidth: '800px', margin: '0 auto' }}>
      <h1 style={{ fontSize: '1.875rem', fontWeight: '700' }}>
        Dr. Atlas Practice Qs
      </h1>
      {/* Authentication controls */}
      <div className="controls" style={{ marginTop: '1rem' }}>
          {!gToken ? (
            <button
              className="button button-primary"
              onClick={requestAccessToken}
            >
              Sign in with Google
            </button>
          ) : (
            <button className="button button-secondary" onClick={signOut}>
              Sign out
            </button>
          )}
          {/* File selector.  Only show after sign-in. */}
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
      {/* Error messages */}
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
      {/* Quiz content */}
      {loadingQuiz ? (
        <p style={{ marginTop: '2rem' }}>Loading quiz…</p>
      ) : questions.length ? (
        <div className="question-container">
          {/* Progress bar */}
          <div className="progress-bar-container">
            <div
              className="progress-bar"
              style={{ width: `${progressPercent}%`, backgroundColor: progressColor }}
            ></div>
          </div>
          {/* Question header */}
          <h2 style={{ marginTop: '1rem', fontSize: '1.25rem' }}>
            Question {currentIndex + 1} / {totalQuestions}
          </h2>
          <p style={{ marginTop: '0.5rem', lineHeight: '1.6' }}>
            {questions[currentIndex].stem}
          </p>
          {/* Options */}
          <div style={{ marginTop: '1rem' }}>
            {renderOptions(questions[currentIndex], currentIndex)}
          </div>
          {/* Navigation */}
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