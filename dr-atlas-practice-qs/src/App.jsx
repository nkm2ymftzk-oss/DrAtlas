import React, { useEffect, useState } from "react";

function App() {
  const [gToken, setGToken] = useState("");
  const [questions, setQuestions] = useState([]);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [answers, setAnswers] = useState({});
  const [loadingQuiz, setLoadingQuiz] = useState(false);
  const [error, setError] = useState("");
  const [selectedFileId, setSelectedFileId] = useState("");

  const CLIENT_ID =
    "993647708947-sk8cgu0gm1lnf3i12t4llp3jtqiuca2q.apps.googleusercontent.com";
  const SCOPES = "https://www.googleapis.com/auth/drive.readonly";

  useEffect(() => {
    const savedToken = localStorage.getItem("dratlas.googleToken");
    if (savedToken) setGToken(savedToken);
    const savedFileId = localStorage.getItem("dratlas.selectedFileId");
    if (savedFileId) loadQuiz(savedFileId);
  }, []);

  const requestAccessToken = async () => {
    const redirectUri = window.location.origin;
    const authUrl = `https://accounts.google.com/o/oauth2/v2/auth?client_id=${CLIENT_ID}&redirect_uri=${redirectUri}&response_type=token&scope=${SCOPES}&include_granted_scopes=true`;
    window.location.href = authUrl;
  };

  useEffect(() => {
    if (window.location.hash.includes("access_token")) {
      const params = new URLSearchParams(window.location.hash.substring(1));
      const token = params.get("access_token");
      if (token) {
        setGToken(token);
        localStorage.setItem("dratlas.googleToken", token);
        window.history.replaceState({}, document.title, window.location.pathname);
      }
    }
  }, []);

  const loadQuiz = async (fileId) => {
    if (!fileId) return;
    setLoadingQuiz(true);
    setError("");

    try {
      const res = await fetch(
        `https://www.googleapis.com/drive/v3/files/${fileId}?alt=media`,
        {
          headers: { Authorization: `Bearer ${gToken}` },
        }
      );

      if (!res.ok) throw new Error(`Drive fetch failed: ${res.status} ${res.statusText}`);

      const data = await res.json();
      console.log("✅ Raw quiz data:", data);

      // ---- UNIVERSAL NORMALIZATION ----
      let items = [];
      if (Array.isArray(data)) items = data;
      else if (Array.isArray(data.questions)) items = data.questions;
      else if (Array.isArray(data.items)) items = data.items;
      else if (Array.isArray(data.data)) items = data.data;
      else if (typeof data === "object") items = Object.values(data);
      else throw new Error("Unrecognized quiz format");

      const normalized = items.map((q, i) => {
        const stem =
          q.Title ||
          q.title ||
          q.stem ||
          q.question ||
          q.prompt ||
          q.qtext ||
          `Question ${i + 1}`;

        const optionsRaw =
          q.Options || q.options || q.choices || q.answers || q.answerOptions || [];
        const answer =
          q.Answer || q.answer || q.correct || q.correctAnswer || q.key || "A";
        const rationales =
          q.Rationales || q.rationales || q.explanations || {};

        // Normalize options
        let options = {};
        if (Array.isArray(optionsRaw)) {
          optionsRaw.forEach((opt, j) => {
            const key = String.fromCharCode(65 + j);
            options[key] = opt;
          });
        } else if (typeof optionsRaw === "object") {
          options = optionsRaw;
        }

        // Normalize rationales
        let ratObj = {};
        if (Array.isArray(rationales)) {
          Object.keys(options).forEach((key, idx) => {
            ratObj[key] = rationales[idx] || "";
          });
        } else if (typeof rationales === "object") {
          ratObj = rationales;
        }

        return { stem, options, answer, rationales: ratObj };
      });

      console.log("✅ Normalized quiz:", normalized.slice(0, 3));

      setQuestions(normalized);
      setSelectedFileId(fileId);
      localStorage.setItem("dratlas.selectedFileId", fileId);
      setCurrentIndex(0);
      setAnswers({});
    } catch (err) {
      console.error("❌ Load quiz error:", err);
      if (String(err).includes("401") || String(err).includes("403")) {
        requestAccessToken();
      } else {
        setError("Failed to load quiz: " + err.message);
      }
    } finally {
      setLoadingQuiz(false);
    }
  };

  const current = questions[currentIndex];

  const handleAnswer = (opt) => {
    setAnswers({ ...answers, [currentIndex]: opt });
  };

  const next = () => {
    if (currentIndex < questions.length - 1) setCurrentIndex(currentIndex + 1);
  };

  const prev = () => {
    if (currentIndex > 0) setCurrentIndex(currentIndex - 1);
  };

  return (
    <div className="p-6 font-sans bg-gray-100 min-h-screen">
      <h1 className="text-3xl font-bold mb-4">Dr. Atlas Practice Qs</h1>

      {!gToken ? (
        <button
          onClick={requestAccessToken}
          className="bg-blue-500 text-white px-4 py-2 rounded"
        >
          Sign in with Google
        </button>
      ) : (
        <>
          {loadingQuiz && <p>Loading quiz...</p>}
          {error && <p className="text-red-500">{error}</p>}

          {questions.length > 0 && current ? (
            <div className="bg-white p-6 rounded shadow-md">
              <h2 className="text-xl font-semibold mb-4">
                {currentIndex + 1}. {current.stem}
              </h2>

              <div className="space-y-2">
                {Object.entries(current.options).map(([key, val]) => (
                  <button
                    key={key}
                    onClick={() => handleAnswer(key)}
                    className={`block w-full text-left px-4 py-2 rounded border ${
                      answers[currentIndex] === key
                        ? "bg-blue-100 border-blue-400"
                        : "bg-white border-gray-300"
                    }`}
                  >
                    {key}. {val}
                  </button>
                ))}
              </div>

              {answers[currentIndex] && (
                <div className="mt-4 p-3 rounded bg-gray-50 border">
                  {answers[currentIndex] === current.answer ? (
                    <p className="text-green-600 font-semibold">
                      ✅ Correct! {current.rationales[answers[currentIndex]]}
                    </p>
                  ) : (
                    <p className="text-red-600 font-semibold">
                      ❌ Incorrect. Correct answer: {current.answer} —{" "}
                      {current.rationales[current.answer]}
                    </p>
                  )}
                </div>
              )}

              <div className="mt-4 flex justify-between">
                <button
                  onClick={prev}
                  disabled={currentIndex === 0}
                  className="px-4 py-2 bg-gray-300 rounded disabled:opacity-50"
                >
                  Previous
                </button>
                <button
                  onClick={next}
                  disabled={currentIndex === questions.length - 1}
                  className="px-4 py-2 bg-blue-500 text-white rounded disabled:opacity-50"
                >
                  Next
                </button>
              </div>
            </div>
          ) : (
            !loadingQuiz && (
              <p>No quiz loaded. Please select a file from your Drive app.</p>
            )
          )}
        </>
      )}
    </div>
  );
}

export default App;
