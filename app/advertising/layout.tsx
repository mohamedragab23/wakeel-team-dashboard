'use client';

import Layout from '@/components/Layout';

export default function AdvertisingLayout({ children }: { children: React.ReactNode }) {
  return (
    <Layout>
      <div className="max-w-[900px] mx-auto">
        <h1 className="text-2xl font-bold mb-2">إعلانات التوظيف</h1>
        <p className="text-sm text-[rgba(234,240,255,0.65)] mb-4">
          إدخال المتقدمين اللي تواصلتي معاهم على واتساب / السوشيال — كل إدخال بيوصل لمسئول التعيينات في محافظته
        </p>
        {children}
      </div>
    </Layout>
  );
}
