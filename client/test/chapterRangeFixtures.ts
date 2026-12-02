import type { ChapterRange, RevisionChapterListItem, SeriesTree } from "../src/api/types";
export const S="ser_000000000001", K="bk_000000000001", K2="bk_000000000002";
export const A="ch_00000000000a", B="ch_00000000000b", C="ch_00000000000c", D="ch_00000000000d", E="ch_00000000000e", H="ch_000000000010";
export const tree:SeriesTree={
  series:{id:S,title:"S",owner_id:"usr_aa",genre_rubric_id:null,foundation:{}},
  books:[{id:K,series_id:S,title:"K",ordinal:1,status:"drafting",label:null,author_id:"usr_aa",language:"English"},
    {id:K2,series_id:S,title:"K2",ordinal:2,status:"drafting",label:null,author_id:"usr_aa",language:"English"}],
};
export const row=(id:string,order_key:string,book_id=K):RevisionChapterListItem=>({
  id,book_id,order_key,title:null,word_count:0,version_id:null,active_version_id:null,revision_token:null,sync:{state:"draft_only",same:false},
});
export const rows=[row(B,"0000001000"),row(A,"0000002000"),row(C,"0000002000"),row(D,"0000003000")];
export const rows2=[row(E,"0000001000",K2)];
export const inserted=[rows[0],row(H,"0000001500"),...rows.slice(1)];
export const ids=rows.map(x=>x.id);
export const dto=(from:string,to:string,chapter_ids:string[],book=K):ChapterRange=>({scope:{books:[book],chapters:{from,to}},chapter_ids});
export const listPath=(book=K)=>`/api/books/${book}/chapters?view=revision-episodes`;
export const rangePath=(start=B,end=C,book=K)=>`/api/books/${book}/chapter-range?start_chapter_id=${start}&end_chapter_id=${end}`;
export const reply=(body:unknown,status=200)=>({status,body});
export const error=(status:number,code:string,message:string,details:unknown=null)=>reply({error:{code,message,details}},status);
