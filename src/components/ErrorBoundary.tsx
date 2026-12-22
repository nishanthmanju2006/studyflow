import React from 'react';

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, message: error.message || 'Something went wrong.' };
  }

  componentDidCatch(error: Error): void {
    console.error('StudyFlow UI boundary caught:', error);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#F7F8FA] flex items-center justify-center p-6">
          <div className="max-w-md w-full bg-white border border-[#E4E7EC] rounded-xl p-6">
            <h2 className="font-display text-xl font-semibold text-[#101828]">
              Something interrupted the session
            </h2>
            <p className="mt-2 text-sm text-[#475467] leading-relaxed">
              {this.state.message.includes('Missing or insufficient permissions')
                ? 'Your account did not have permission for that database request. Try signing in again.'
                : 'An unexpected error occurred while displaying this view.'}
            </p>
            <button
              onClick={() => window.location.reload()}
              className="mt-5 px-4 py-2 text-sm font-medium bg-[#0F4C5C] text-white rounded-lg hover:bg-[#0B3A47] transition-colors"
            >
              Reload StudyFlow
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
