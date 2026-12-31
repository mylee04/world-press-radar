import { PressLibrary } from '@/components/press-library';
import '../monitor.css';
import './library.css';

export const metadata={title:'전자책 서가 | World Press Radar'};
export default function LibraryPage(){
  return <div lang="ko"><PressLibrary/></div>;
}
