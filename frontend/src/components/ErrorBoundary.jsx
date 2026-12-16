import { Component } from 'react';
import { AlertTriangle } from 'lucide-react';

export default class ErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error) {
    return { hasError: true, error };
  }

  componentDidCatch(error, errorInfo) {
    console.error('Unhandled SyncSpace UI Error:', error, errorInfo);
  }

  handleReset = () => {
    this.setState({ hasError: false, error: null });
    window.location.reload();
  };

  render() {
    if (this.state.hasError) {
      return (
        <div style={{
          minHeight: '100vh',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          background: '#f0f0e8',
          padding: '24px',
          fontFamily: "'DM Sans', -apple-system, sans-serif",
          color: '#1a2920'
        }}>
          <div style={{
            background: '#ffffff',
            border: '1px solid #d2d6c9',
            borderRadius: '14px',
            padding: '32px',
            maxWidth: '480px',
            width: '100%',
            boxShadow: '0 8px 30px rgba(0,0,0,0.06)',
            textAlign: 'center'
          }}>
            <div style={{
              width: '48px',
              height: '48px',
              borderRadius: '50%',
              background: '#fdf0ed',
              color: '#b54724',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              margin: '0 auto 16px'
            }}>
              <AlertTriangle size={22} aria-hidden="true" />
            </div>
            <h2 style={{ fontSize: '20px', fontWeight: 600, margin: '0 0 8px', color: '#19362a' }}>Something went wrong</h2>
            <p style={{ fontSize: '14px', color: '#566055', margin: '0 0 20px', lineHeight: 1.55 }}>
              SyncSpace encountered an unexpected interface error. Reload the workspace to continue safely.
            </p>
            {import.meta.env.DEV && this.state.error?.message && (
              <pre style={{
                background: '#f9f9f6',
                border: '1px solid #e1e3d8',
                borderRadius: '8px',
                padding: '10px 12px',
                fontSize: '12px',
                color: '#b54724',
                textAlign: 'left',
                overflowX: 'auto',
                marginBottom: '20px'
              }}>
                {this.state.error.message}
              </pre>
            )}
            <button
              type="button"
              onClick={this.handleReset}
              style={{
                width: '100%',
                background: '#19362a',
                color: '#ffffff',
                border: 'none',
                borderRadius: '8px',
                padding: '12px 20px',
                fontSize: '14px',
                fontWeight: 600,
                cursor: 'pointer'
              }}
            >
              Reload SyncSpace
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

