import React, { useEffect, useState } from "react";
import { useSearchParams, Link } from "react-router-dom";
import { suppressionService } from "@/services";
import { MailX, CheckCircle2, AlertTriangle, Loader2 } from "lucide-react";

const Unsubscribe = () => {
  const [searchParams] = useSearchParams();
  const token = searchParams.get("token") || "";

  const [status, setStatus] = useState("loading"); // loading | ready | submitting | success | error
  const [email, setEmail] = useState("");
  const [errorMessage, setErrorMessage] = useState("");

  useEffect(() => {
    let active = true;

    const validate = async () => {
      if (!token) {
        setStatus("error");
        setErrorMessage("Missing unsubscribe token. Please use the link from your email.");
        return;
      }

      setStatus("loading");
      setErrorMessage("");
      try {
        const res = await suppressionService.validateToken(token);
        if (!active) return;
        setEmail(res?.email || "");
        setStatus("ready");
      } catch (err) {
        if (!active) return;
        setStatus("error");
        setErrorMessage(
          err?.message || "This unsubscribe link is invalid or has been tampered with."
        );
      }
    };

    validate();
    return () => {
      active = false;
    };
  }, [token]);

  const handleConfirm = async () => {
    setStatus("submitting");
    setErrorMessage("");
    try {
      const res = await suppressionService.confirmUnsubscribe(token);
      if (res?.email) setEmail(res.email);
      setStatus("success");
    } catch (err) {
      setStatus("error");
      setErrorMessage(
        err?.message || "Unable to process your unsubscribe request. The link may be invalid."
      );
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50 px-4 py-12 dark:bg-slate-950">
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-8 shadow-sm dark:border-slate-800 dark:bg-slate-900">
        {status === "loading" && (
          <div className="flex flex-col items-center py-8 text-center">
            <Loader2 className="h-10 w-10 animate-spin text-teal-600" />
            <h1 className="mt-4 text-lg font-semibold text-slate-900 dark:text-white">
              Verifying your link...
            </h1>
            <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
              Please wait while we validate your unsubscribe request.
            </p>
          </div>
        )}

        {status === "ready" && (
          <div className="text-center">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-teal-50 text-teal-600 dark:bg-teal-900/30 dark:text-teal-400">
              <MailX className="h-6 w-6" />
            </div>
            <h1 className="mt-4 text-xl font-bold text-slate-900 dark:text-white">
              Unsubscribe from emails
            </h1>
            <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">
              Confirm below to stop receiving campaign and sequence emails at{" "}
              <span className="font-semibold text-slate-900 dark:text-white">{email}</span>.
            </p>
            <button
              type="button"
              onClick={handleConfirm}
              className="mt-6 inline-flex w-full items-center justify-center rounded-xl bg-teal-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-teal-700 focus:outline-none focus:ring-2 focus:ring-teal-500 focus:ring-offset-2"
            >
              Confirm Unsubscribe
            </button>
          </div>
        )}

        {status === "submitting" && (
          <div className="flex flex-col items-center py-8 text-center">
            <Loader2 className="h-10 w-10 animate-spin text-teal-600" />
            <h1 className="mt-4 text-lg font-semibold text-slate-900 dark:text-white">
              Updating your preferences...
            </h1>
            <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
              Removing {email} from active campaigns.
            </p>
          </div>
        )}

        {status === "success" && (
          <div className="text-center">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-emerald-50 text-emerald-600 dark:bg-emerald-900/30 dark:text-emerald-400">
              <CheckCircle2 className="h-6 w-6" />
            </div>
            <h1 className="mt-4 text-xl font-bold text-slate-900 dark:text-white">
              You&apos;ve been unsubscribed
            </h1>
            <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">
              <span className="font-semibold text-slate-900 dark:text-white">{email}</span> has
              been added to the suppression list. Active sequences have been stopped and you will
              not receive further emails.
            </p>
          </div>
        )}

        {status === "error" && (
          <div className="text-center">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-red-50 text-red-600 dark:bg-red-900/30 dark:text-red-400">
              <AlertTriangle className="h-6 w-6" />
            </div>
            <h1 className="mt-4 text-xl font-bold text-slate-900 dark:text-white">
              Invalid Unsubscribe Link
            </h1>
            <p className="mt-2 text-sm text-red-600 dark:text-red-400">{errorMessage}</p>
            <p className="mt-4 text-xs text-slate-500 dark:text-slate-400">
              If you believe this is a mistake, please open the unsubscribe link directly from your
              original email.
            </p>
            <div className="mt-6">
              <Link
                to="/"
                className="inline-flex items-center justify-center rounded-xl border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                Return to SalesForge
              </Link>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default Unsubscribe;