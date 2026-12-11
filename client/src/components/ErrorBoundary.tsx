/**
 * ErrorBoundary — C5：路由级错误边界
 *
 * 防止单个页面渲染异常导致整站白屏（React 渲染错误无法被 try/catch 捕获）。
 * 仅捕获子树渲染期错误，提供友好降级 UI + 「重试」复位。
 * 用法：包裹页面内容（见 App.tsx 的 renderPage 外层）。
 */
import React from 'react';

interface ErrorBoundaryState {
  hasError: boolean;
  error?: Error;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode; label?: string },
  ErrorBoundaryState
> {
  state: ErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    // 仅记录，不留 console 噪声刷屏；真实故障已在 error.message 暴露
    console.error('[ErrorBoundary]', error?.message, info?.componentStack);
  }

  handleRetry = () => this.setState({ hasError: false, error: undefined });

  render() {
    if (this.state.hasError) {
      const label = this.props.label || '当前页面';
      return (
        <div style={{
          margin: '40px auto', maxWidth: 520, padding: 28, textAlign: 'center',
          border: '1px solid #fecaca', borderRadius: 12, background: '#fff5f5',
        }}>
          <div style={{ fontSize: 32, marginBottom: 10 }}>⚠️</div>
          <div style={{ fontSize: 16, fontWeight: 600, color: '#b91c1c', marginBottom: 6 }}>
            {label}渲染出错
          </div>
          <div style={{ fontSize: 13, color: '#6b7280', marginBottom: 16, lineHeight: 1.6 }}>
            该模块出现异常，但不会影响其他功能。可点击下方按钮重试，或切换到其他页面。
          </div>
          {this.state.error?.message && (
            <pre style={{
              fontSize: 11.5, color: '#9ca3af', textAlign: 'left',
              background: '#f8fafb', border: '1px solid #e5e7eb', borderRadius: 8,
              padding: 10, margin: '0 0 16px', overflowX: 'auto', whiteSpace: 'pre-wrap',
            }}>{this.state.error.message}</pre>
          )}
          <div style={{ display: 'flex', gap: 10, justifyContent: 'center' }}>
            <button onClick={this.handleRetry}
                    style={{ padding: '8px 18px', borderRadius: 6, border: 'none', background: '#00A0E9', color: '#fff', cursor: 'pointer', fontSize: 13, fontWeight: 500 }}>
              重试
            </button>
            <button onClick={() => { try { localStorage.removeItem('ci:lastPage'); } catch {/* ignore */ } window.location.reload(); }}
                    style={{ padding: '8px 18px', borderRadius: 6, border: '1px solid #d1d5db', background: '#fff', cursor: 'pointer', fontSize: 13 }}>
              刷新页面
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
