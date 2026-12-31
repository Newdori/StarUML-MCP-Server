using System;
namespace Desk
{
    public partial class MainForm : Form
    {
        private readonly ITaskStore _store;
        private readonly Notifier _notifier = new Notifier();
        public string Title { get; set; } = "할 일";

        public MainForm(ITaskStore store) { _store = store; }

        private async void SaveButton_Click(object sender, EventArgs e)
        {
            var path = @"C:\temp\"; // 끝이 역슬래시인 축자 문자열
            if (_store.Exists(Title)) { _notifier.Warn("중복"); return; }
            await _store.SaveAsync(Title, path);
            _notifier.Done();
        }
    }
}
