using System;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Text;
using System.Diagnostics;
using System.Windows.Forms;
using System.Web.Script.Serialization;
using System.Threading;
class Downloader:Form {
    readonly TextBox urls=new TextBox();
    readonly ListView queue=new ListView();
    readonly Label summary=new Label();
    readonly Button start=new Button(), pause=new Button();
    readonly Color accent=Color.FromArgb(188,250,87),panel=Color.FromArgb(31,36,44);
    readonly string home=AppDomain.CurrentDomain.BaseDirectory;
    Process worker;
    bool paused,closing;
    [STAThread] static void Main(){
        using(var mutex=new Mutex(false,@"Local\autovodDownloadQueue")){
            if(!mutex.WaitOne(0)){MessageBox.Show("The downloader is already open.");return;}
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            Application.Run(new Downloader());
        }
    }
    void Place(Control c,int x,int y,int w,int h,string text){
        c.SetBounds(x,y,w,h);c.Text=text;c.Anchor=AnchorStyles.Top|AnchorStyles.Left;
        Controls.Add(c);
    }
    void ButtonStyle(Button b,int x,int y,int w,string name,bool primary=false){
        Place(b,x,y,w,40,name);
        b.FlatStyle=FlatStyle.Flat;b.FlatAppearance.BorderSize=0;b.Cursor=Cursors.Hand;
        b.BackColor=primary?accent:panel;b.ForeColor=primary?Color.Black:Color.White;
    }
    Downloader(){
        Text="autovod  /  VOD Downloader";
        Font=new Font("Segoe UI",10);BackColor=Color.FromArgb(16,19,24);ForeColor=Color.WhiteSmoke;
        ClientSize=new Size(940,640);MinimumSize=new Size(860,630);
        StartPosition=FormStartPosition.CenterScreen;
        var icon=Path.Combine(home,@"..\src-tauri\icons\icon.ico");
        if(File.Exists(icon))Icon=new Icon(icon);
        Place(new Label{ForeColor=accent,Font=new Font("Segoe UI",10,FontStyle.Bold)},24,20,530,25,"autovod     /     VOD DOWNLOADER");
        Place(new Label{Font=new Font("Segoe UI",17,FontStyle.Bold)},23,50,650,40,"YouTube queue");
        var open=new Button();ButtonStyle(open,730,24,186,"Open footage folder");
        open.Anchor=AnchorStyles.Top|AnchorStyles.Right;
        open.Click+=(s,e)=>Process.Start("explorer.exe","\""+Path.GetFullPath(Path.Combine(home,@"..\footage"))+"\"");
        Place(new Label{ForeColor=Color.Silver},24,96,805,25,"Paste one authorized video link per line.   •   Native 1080p60 only   /   MP4 with audio");
        urls.Multiline=true;urls.AcceptsReturn=true;urls.ScrollBars=ScrollBars.Vertical;
        urls.BackColor=panel;urls.ForeColor=Color.White;urls.BorderStyle=BorderStyle.FixedSingle;
        urls.Font=new Font("Consolas",11);urls.WordWrap=false;
        Place(urls,24,126,892,124,"");urls.Anchor|=AnchorStyles.Right;
        ButtonStyle(start,24,264,176,"Download queue",true);
        ButtonStyle(pause,212,264,194,"Pause after current");pause.Enabled=false;
        var clear=new Button();ButtonStyle(clear,418,264,105,"Clear");
        clear.Click+=(s,e)=>{if(worker==null){queue.Items.Clear();urls.Clear();summary.Text="Ready";}};
        Place(new Label{ForeColor=Color.Silver},24,322,265,22,"VIDEO LINK");
        Place(new Label{ForeColor=Color.Silver},306,322,130,22,"STATUS");
        Place(new Label{ForeColor=Color.Silver},444,322,300,22,"PROGRESS  /  RESULT");
        queue.View=View.Details;queue.HeaderStyle=ColumnHeaderStyle.None;
        queue.Columns.Add("Video",282);queue.Columns.Add("Status",138);queue.Columns.Add("Details",434);
        queue.BackColor=panel;queue.ForeColor=Color.WhiteSmoke;queue.BorderStyle=BorderStyle.None;
        queue.FullRowSelect=true;queue.ShowItemToolTips=true;queue.HideSelection=false;
        Place(queue,24,348,892,226,"");queue.Anchor|=AnchorStyles.Bottom|AnchorStyles.Right;
        queue.Resize+=(s,e)=>queue.Columns[2].Width=Math.Max(180,queue.ClientSize.Width-445);
        queue.DoubleClick+=(s,e)=>{if(queue.SelectedItems.Count>0)MessageBox.Show(queue.SelectedItems[0].ToolTipText,"Download details");};
        Place(summary,24,589,892,40,"Ready   ·   Saved files go directly into autovod’s footage folder.");
        summary.ForeColor=accent;summary.Anchor=AnchorStyles.Bottom|AnchorStyles.Left|AnchorStyles.Right;
        start.Click+=(s,e)=>{
            var lines=urls.Lines.Select(t=>t.Trim()).Where(t=>t.Length>0).ToArray();
            if(lines.Length==0){urls.Focus();summary.Text="Paste at least one video URL.";return;}
            queue.Items.Clear();
            foreach(var line in lines)queue.Items.Add(new ListViewItem(new[]{line,"Waiting",""}));
            worker=new Process();
            worker.StartInfo=new ProcessStartInfo("node.exe","queue.mjs"){
                WorkingDirectory=home,UseShellExecute=false,CreateNoWindow=true,
                RedirectStandardInput=true,RedirectStandardOutput=true,RedirectStandardError=true,
                StandardOutputEncoding=Encoding.UTF8,StandardErrorEncoding=Encoding.UTF8};
            start.Enabled=clear.Enabled=urls.Enabled=false;pause.Enabled=false;
            summary.Text="Checking queue…";var job=worker;
            System.Threading.Tasks.Task.Run(()=>{
                string error="";
                try{
                    job.Start();BeginInvoke(new Action(()=>pause.Enabled=true));
                    var stderr=job.StandardError.ReadToEndAsync();
                    job.StandardInput.WriteLine(new JavaScriptSerializer().Serialize(lines));
                    string line;
                    while((line=job.StandardOutput.ReadLine())!=null){
                        var item=new JavaScriptSerializer().Deserialize<UpdateRow>(line);
                        BeginInvoke(new Action(()=>UpdateItem(item)));
                    }
                    job.WaitForExit();if(job.ExitCode!=0)error=stderr.Result;
                }catch(Exception ex){error=ex.Message;}
                BeginInvoke(new Action(()=>{
                    worker=null;job.Dispose();paused=false;pause.Text="Pause after current";
                    start.Enabled=clear.Enabled=urls.Enabled=true;pause.Enabled=false;
                    if(error.Length>0){summary.Text="Queue error. Check Node.js and downloader files.";MessageBox.Show(error);}
                    else Summary(true); if(closing)Close();
                }));
            });
        };
        pause.Click+=(s,e)=>{
            try{
                if(worker==null||worker.HasExited)return;
                worker.StandardInput.WriteLine(paused?"resume":"pause");paused=!paused;
                pause.Text=paused?"Resume queue":"Pause after current";Summary(false);
            }catch(InvalidOperationException){}catch(IOException){}
        };
        FormClosing+=(s,e)=>{
            if(worker!=null && e.CloseReason==CloseReason.UserClosing){
                e.Cancel=true;
                if(closing)return;
                if(MessageBox.Show("Stop the queue after the active video finishes and close automatically? Waiting links will be discarded.","Close queue",MessageBoxButtons.YesNo)!=DialogResult.Yes)return;
                try{worker.StandardInput.WriteLine("stop");closing=true;pause.Enabled=false;Summary(false);}catch(InvalidOperationException){}catch(IOException){}
            }
        };
        Shown+=(s,e)=>urls.Focus();
    }
    public class UpdateRow{public int row{get;set;} public string status{get;set;} public string detail{get;set;}}
    void UpdateItem(UpdateRow update){
        var item=queue.Items[update.row];
        item.SubItems[1].Text=update.status;item.SubItems[2].Text=update.detail;
        item.ToolTipText=update.detail;
        item.ForeColor=update.status=="Saved"?accent:update.status=="Failed"||update.status=="Invalid"?Color.LightSalmon:Color.WhiteSmoke;
        item.EnsureVisible();Summary(false);
    }
    void Summary(bool done){
        var rows=queue.Items.Cast<ListViewItem>().Select(i=>i.SubItems[1].Text).ToArray();
        summary.Text=(done?"Finished":closing?"Finishing current video":paused?"Paused after current":"Processing")+"   /   "+rows.Count(x=>x=="Saved")+" saved     "+rows.Count(x=>x=="Skipped")+" skipped     "+rows.Count(x=>x=="Failed"||x=="Invalid")+" need attention     "+rows.Count(x=>x=="Waiting")+" waiting";
    }
}
