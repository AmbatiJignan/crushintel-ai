import { Component, type ErrorInfo, type ReactNode } from 'react';

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  message: string;
}

export default class CrashIntelSceneErrorBoundary extends Component<
  Props,
  State
> {
  state: State = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, message: error.message };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('CRASHINTEL 3D Viewport Error:', error, info);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div
          role="alert"
          style={{
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            width: '100%',
            height: '100%',
            background: '#09111f',
            color: '#f8fafc',
            padding: '24px',
            textAlign: 'center',
          }}
        >
          <h1 style={{ fontSize: '20px', marginBottom: '8px' }}>
            3D Viewport Initialization Failed
          </h1>
          <p style={{ color: '#cbd5e1', maxWidth: '520px' }}>
            {this.state.message || 'WebGL context could not be initialized.'}
          </p>
        </div>
      );
    }
    return this.props.children;
  }
}
