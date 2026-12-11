/**
 * 冒烟测试：全局 Toast 消息总线（toastStore）
 *
 * 该总线是「用户反馈可见性」（宪法 条款四）的核心基础设施：
 * 任何异步写操作（内联编辑保存 / 来源验证 / 报告生成）都通过它触发全局提示，
 * 因此必须保证「发布 → 订阅者收到」链路可靠。本测试无网络依赖，纯单元验证。
 */
import { describe, it, expect } from 'vitest';
import toastStore, { subscribeToast, type ToastItem } from '../components/toastStore';

describe('toastStore 消息总线', () => {
  it('toast.error 会向订阅者推送 error 类型消息', () => {
    const received: ToastItem[] = [];
    const unsub = subscribeToast((t) => received.push(t));
    toastStore.error('请求失败');
    expect(received).toHaveLength(1);
    expect(received[0].type).toBe('error');
    expect(received[0].message).toBe('请求失败');
    expect(typeof received[0].id).toBe('number');
    unsub();
  });

  it('success / warning / info 各自携带正确类型', () => {
    const received: ToastItem[] = [];
    const unsub = subscribeToast((t) => received.push(t));
    toastStore.success('已保存');
    toastStore.warning('注意');
    toastStore.info('提示');
    expect(received.map((t) => t.type)).toEqual(['success', 'warning', 'info']);
    unsub();
  });

  it('同型同文案在去重窗口内只推送一次（阶段5 P-UX-1 防「拦截器+页面」双弹）', () => {
    const received: ToastItem[] = [];
    const unsub = subscribeToast((t) => received.push(t));
    toastStore.error('启动爬取失败');
    toastStore.error('启动爬取失败'); // 模拟 axios 拦截器已弹、页面 catch 再补同文案
    toastStore.error('另一条错误');   // 不同文案不受去重影响
    expect(received.map((t) => t.message)).toEqual(['启动爬取失败', '另一条错误']);
    unsub();
  });

  it('取消订阅后不再收到消息', () => {
    const received: ToastItem[] = [];
    const unsub = subscribeToast((t) => received.push(t));
    unsub();
    toastStore.error('不应被收到');
    expect(received).toHaveLength(0);
  });
});
