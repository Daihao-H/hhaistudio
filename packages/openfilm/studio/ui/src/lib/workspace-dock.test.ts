import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_WORKSPACE, DEFAULT_CANVAS_WORKSPACE, defaultWorkspace, workspacePresets, readWorkspaceLayout } from './workspaces.ts';
import { defaultDockTree, dockFrames, dockPanels, readDockTree, visibleDockPanels, moveDock, resizeDock, dockDropAt, type DockNode } from './workspace-dock.ts';

const all = { ...DEFAULT_WORKSPACE, assets:true, layers:true, libraryDock:'left' as const };
const leaves = (node: DockNode): string[] => 'panel' in node ? [node.panel] : [...leaves(node.first),...leaves(node.second)];
const equalRect = (a: object|undefined,b:object|undefined) => assert.deepEqual(a,b);

test('every preset stays in its own page and the edit default is the library column of the UI pass',()=>{
  for(const page of ['edit','canvas','audio','deliver'] as const)for(const preset of workspacePresets(page))assert.equal(preset.layout.page,page);
  /* UI pass (docs/tasks/UI-apple-pass.md): the library is a 460 px column of the edit page, not a pane inside the
     assistant; the timeline keeps fitting its content (null) and falls back to 320 px when it has nothing to fit */
  assert.equal(DEFAULT_WORKSPACE.libraryDock,'left');
  assert.equal(DEFAULT_WORKSPACE.assets,true);
  assert.equal(DEFAULT_WORKSPACE.assetsWidth,460);
  assert.equal(DEFAULT_WORKSPACE.timelineHeight,null);
  assert.equal(dockFrames(defaultDockTree(DEFAULT_WORKSPACE),{width:2000,height:1200},visibleDockPanels(DEFAULT_WORKSPACE,true)).panels.timeline?.height,320);
  assert.equal(DEFAULT_CANVAS_WORKSPACE.assets,false);
  assert.deepEqual(workspacePresets('edit').map(p=>p.id),['standard','library','focus']);
});
test('each page has its own allowed panels and default tree; edit keeps its original six leaves and gains the scopes',()=>{
  assert.deepEqual(dockPanels('canvas'),['canvas','chat','library']);
  assert.deepEqual(dockPanels('edit'),['viewer','chat','library','layers','inspector','timeline','scopes']);
  assert.deepEqual(dockPanels('audio'),['viewer','chat','library','inspector','timeline','mixer','scopes']);
  assert.deepEqual(dockPanels('deliver'),['viewer','chat','library','inspector','timeline','exportQueue']);
  for(const page of ['edit','canvas','audio','deliver'] as const){
    const layout=defaultWorkspace(page),tree=defaultDockTree(layout);
    assert.deepEqual(leaves(tree).sort(),[...dockPanels(page)].sort());
    assert.ok(readDockTree(tree,page),`${page} default tree is valid`);
    assert.ok(readWorkspaceLayout({...layout,tree}),`${page} default layout keeps its tree`);
  }
  assert.equal(readDockTree(defaultDockTree(DEFAULT_CANVAS_WORKSPACE),'edit'),null,'a canvas tree is not an edit tree');
  assert.equal(readDockTree(defaultDockTree(defaultWorkspace('audio')),'edit'),null,'an audio tree with its mixer is not an edit tree');
  assert.equal(defaultWorkspace('audio').mixer,false,'the audio page opens without its mixer');
});
test('all moves and center swaps preserve each panel exactly once and remain valid portable trees',()=>{
  const tree=defaultDockTree(all);
  for(const source of dockPanels('edit'))for(const target of [...dockPanels('edit'),'root'] as const)for(const edge of ['left','right','top','bottom','center'] as const){
    const next=moveDock(tree,source,target,edge);
    assert.deepEqual(leaves(next).sort(),dockPanels('edit').sort());
    assert.ok(readDockTree(next,'edit'));
    const stored=readWorkspaceLayout({...all,tree:next});assert.ok(stored);
  }
});
test('nested docking actually changes panel geometry, including the viewer, chat and timeline',()=>{
  const tree=defaultDockTree(all), visible=visibleDockPanels(all,true),viewport={width:2000,height:1200};
  for (const layersSide of ['left','right'] as const) for (const inspectorSide of ['left','right'] as const) {
    const layout={...all,layersSide,inspectorSide}, current=dockFrames(defaultDockTree(layout),viewport,visible);
    const order: Array<'layers'|'inspector'|'viewer'>=['layers','inspector','viewer'];
    order.sort((a,b)=>current.panels[a]!.left-current.panels[b]!.left);
    assert.deepEqual(order,[...(layersSide==='left'?['layers']:[]),...(inspectorSide==='left'?['inspector']:[]),'viewer',...(layersSide==='right'?['layers']:[]),...(inspectorSide==='right'?['inspector']:[])], 'entering edit preserves the existing panel order');
  }
  const moved=moveDock(tree,'timeline','viewer','left');
  const frame=dockFrames(moved,viewport,visible);
  assert.ok(frame.panels.timeline!.left<frame.panels.viewer!.left);
  assert.equal(frame.panels.timeline!.top,frame.panels.viewer!.top);
  assert.equal(frame.panels.timeline!.height,frame.panels.viewer!.height);
  const swap=dockFrames(moveDock(moved,'viewer','chat','center'),viewport,visible);
  /* the two exchange branches: the viewer lands in the assistant's column and the assistant in the picture's row.
     Their widths may differ by the split's own accounting, so the row height is what proves the exchange. */
  assert.deepEqual([swap.panels.viewer!.left,swap.panels.viewer!.top],[0,32]);
  assert.equal(swap.panels.chat!.height,frame.panels.viewer!.height);
  assert.ok(swap.panels.chat!.left>swap.panels.viewer!.left);
  const outer=dockFrames(moveDock(tree,'chat','root','bottom'),viewport,visible);
  assert.equal(outer.panels.chat!.top+outer.panels.chat!.height,1200);
  assert.equal(outer.panels.chat!.width,2000);
});
test('hidden panels keep their branch and reopening restores it; splits never overlap at compact sizes',()=>{
  const tree=moveDock(defaultDockTree(all),'library','viewer','bottom');
  for(const width of [0,500,980,2000])for(const height of [32,400,600,1200]){
    const visible=visibleDockPanels(all,true), frames=dockFrames(tree,{width,height},visible);
    const rects=Object.values(frames.panels);
    for(const rect of rects){for(const value of Object.values(rect))assert.ok(Number.isFinite(value)&&value>=0);assert.ok(rect.left+rect.width<=width);assert.ok(rect.top+rect.height<=height);}
    for(let i=0;i<rects.length;i++)for(let j=i+1;j<rects.length;j++){
      const a=rects[i],b=rects[j];assert.ok(a.width===0||a.height===0||b.width===0||b.height===0||a.left+a.width<=b.left||b.left+b.width<=a.left||a.top+a.height<=b.top||b.top+b.height<=a.top);
    }
  }
  const viewport={width:1800,height:1000},before=dockFrames(tree,viewport,visibleDockPanels(all,true));
  assert.equal(dockFrames(tree,viewport,visibleDockPanels({...all,assets:false},true)).panels.library,undefined);
  equalRect(dockFrames(tree,viewport,visibleDockPanels(all,true)).panels.library,before.panels.library);
});
test('resizing a nested split changes its ratio without altering other branches; invalid trees are rejected',()=>{
  const tree=defaultDockTree(all),visible=visibleDockPanels(all,true),viewport={width:2000,height:1200};
  const frames=dockFrames(tree,viewport,visible),seam=frames.seams.find(s=>s.axis==='y')!;
  const changed=resizeDock(tree,seam.path,.4);
  assert.ok(readDockTree(changed,'edit'));
  assert.notDeepEqual(dockFrames(changed,viewport,visible).panels.timeline,frames.panels.timeline);
  equalRect(dockFrames(changed,viewport,visible).panels.chat,frames.panels.chat);
  for(const invalid of [{panel:'viewer'}, {...tree,ratio:NaN}, {...tree,size:Infinity},defaultDockTree(DEFAULT_CANVAS_WORKSPACE)])assert.equal(readDockTree(invalid,'edit'),null);
});
test('drop affordances distinguish nested edges, center swap and the outer workspace edges',()=>{
  const frames=dockFrames(defaultDockTree(all),{width:2000,height:1200},visibleDockPanels(all,true));
  const view=frames.panels.viewer!;
  assert.equal(dockDropAt(frames.panels,frames.root,view.left+view.width/2,view.top+view.height/2,'chat')?.edge,'center');
  assert.equal(dockDropAt(frames.panels,frames.root,view.left+2,view.top+view.height/2,'chat')?.edge,'left');
  assert.equal(dockDropAt(frames.panels,frames.root,5,500,'chat')?.target,'root');
  assert.equal(dockDropAt(frames.panels,frames.root,-1,500,'chat'),null);
});

test('library embedding and visibility remain separate and reversible without changing the tree',async()=>{
  const {setDockPanelVisible,setLibraryInsideChat}=await import('./workspace-dock.ts');
  for(const dock of ['left','right','bottom'] as const) {
    const original={...all,libraryDock:dock,tree:defaultDockTree(all)};
    const inside=setLibraryInsideChat(original,true,dock);
    assert.equal(inside.libraryDock,'chat');assert.equal(inside.assets,true);
    const hidden=setDockPanelVisible(inside,'library',false);
    assert.equal(hidden.assets,false);assert.equal(hidden.libraryDock,'chat');
    assert.equal(setDockPanelVisible(hidden,'library',true).libraryDock,'chat');
    assert.deepEqual(setLibraryInsideChat(inside,false,dock),original);
    assert.equal(setLibraryInsideChat(hidden,false,dock).assets,false);
    const parentHidden=setDockPanelVisible(inside,'chat',false);
    assert.equal(parentHidden.chat,false);assert.equal(parentHidden.assets,false);
    assert.equal(setDockPanelVisible(parentHidden,'library',true).chat,true);
  }
});

test('M3-8: an edit tree written before the scopes joined the page is kept, its missing leaf added hidden',()=>{
  /* the six leaves Edit had: a picture over a timeline, the inspector, the chat, the library and the layers beside it */
  const old={axis:'x' as const,ratio:.5,first:{axis:'y' as const,ratio:.5,first:{panel:'viewer' as const},second:{panel:'timeline' as const}},second:{axis:'y' as const,ratio:.5,first:{panel:'inspector' as const},second:{axis:'x' as const,ratio:.5,first:{panel:'chat' as const},second:{axis:'y' as const,ratio:.5,first:{panel:'library' as const},second:{panel:'layers' as const}}}}};
  assert.equal(readDockTree(old,'edit'),null,'the strict reader still refuses a tree that is missing a panel');
  const padded=readDockTree(old,'edit',true);
  assert.ok(padded,'the reader of stored layouts keeps it');
  assert.deepEqual(leaves(padded).sort(),[...dockPanels('edit')].sort(),'every panel the page allows is there, once');
  /* padding rescues an incomplete tree, never a wrong one: a panel of another page is still refused */
  assert.equal(readDockTree({...old,second:{panel:'mixer' as const}},'edit',true),null);
  const layout=readWorkspaceLayout({...all,tree:old});
  assert.ok(layout,'an old saved edit layout is not thrown away');
  assert.equal(layout.scopes,false,'the new panel stays hidden until it is asked for');
  assert.deepEqual(leaves(layout.tree!).sort(),[...dockPanels('edit')].sort());
});
