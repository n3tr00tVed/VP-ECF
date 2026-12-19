import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import { Button } from './Button';

interface ErrorBoundaryProps {
  children: ReactNode;
  /** Optional custom fallback; the default is a calm recovery card. */
  fallback?: ReactNode;
}

interface ErrorBoundaryState {
  error: Error | null;
}

/**
 * Last-resort boundary for lazy route chunks and render failures. Without it a
 * failed dynamic import leaves a blank page with no way forward.
 *
 * The message intentionally avoids surfacing stack traces or data to the user;
 * the details go to the console for the operator.
 */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('Unhandled application error', error, info.componentStack);
  }

  private reset = (): void => {
    this.setState({ error: null });
  };

  private reload = (): void => {
    window.location.reload();
  };

  render(): ReactNode {
    if (!this.state.error) return this.props.children;
    if (this.props.fallback) return this.props.fallback;

    return (
      <div
        role="alert"
        className="flex min-h-[60vh] flex-col items-center justify-center px-4 py-12 text-center"
      >
        <span className="flex h-12 w-12 items-center justify-center rounded-full bg-amber-50 text-amber-600 ring-1 ring-inset ring-amber-200">
          <AlertTriangle className="h-6 w-6" aria-hidden="true" />
        </span>
        <h1 className="mt-4 text-lg font-semibold text-slate-900">Something went wrong on this screen</h1>
        <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed text-slate-500">
          Your saved data is untouched. Try the screen again; if the problem continues, reload the
          application.
        </p>
        <div className="mt-5 flex flex-col gap-2 sm:flex-row">
          <Button variant="outline" onClick={this.reset}>
            Try again
          </Button>
          <Button onClick={this.reload} icon={<RefreshCw className="h-4 w-4" />}>
            Reload application
          </Button>
        </div>
      </div>
    );
  }
}
