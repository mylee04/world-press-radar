import { BroadcastWall } from '@/components/broadcast-wall';
import './live.css';

export const metadata = {
  title: '국내 방송 모니터 | World Press Radar',
  description: '방송사 공식 YouTube 채널의 최근 방송을 한 화면에서 비교합니다.',
};

export default function LivePage() {
  return <BroadcastWall/>;
}
