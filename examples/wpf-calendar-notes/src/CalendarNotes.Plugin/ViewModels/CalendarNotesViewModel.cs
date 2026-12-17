using System;
using System.Collections.Generic;
using System.Collections.ObjectModel;
using System.Globalization;
using System.Linq;
using CalendarNotes.Plugin.Models;
using CalendarNotes.Plugin.Services;
using Prism.Commands;
using Prism.Mvvm;

namespace CalendarNotes.Plugin.ViewModels
{
    public class CalendarNotesViewModel : BindableBase
    {
        private static readonly string[] Weekdays = { "星期日", "星期一", "星期二", "星期三", "星期四", "星期五", "星期六" };

        private readonly INoteRepository _repository;
        private List<Note> _all = new List<Note>();
        private DateTime _selectedDate;
        private string _searchText = "";
        private string _editorTitle = "";
        private string _editorContent = "";
        private string _statusText = "";
        private Note _selectedNote;
        private DateNoteSummary _selectedMark;

        public CalendarNotesViewModel(INoteRepository repository)
        {
            if (repository == null) throw new ArgumentNullException("repository");
            _repository = repository;
            Notes = new ObservableCollection<Note>();
            MarkedDates = new ObservableCollection<DateNoteSummary>();
            CreateNoteCommand = new DelegateCommand(CreateNote);
            SaveNoteCommand = new DelegateCommand(SaveNote);
            DeleteNoteCommand = new DelegateCommand(DeleteNote);
            TodayCommand = new DelegateCommand(GoToToday);
            _selectedDate = DateTime.Today;
            Reload();
        }

        public ObservableCollection<Note> Notes { get; private set; }

        public ObservableCollection<DateNoteSummary> MarkedDates { get; private set; }

        public DelegateCommand CreateNoteCommand { get; private set; }

        public DelegateCommand SaveNoteCommand { get; private set; }

        public DelegateCommand DeleteNoteCommand { get; private set; }

        public DelegateCommand TodayCommand { get; private set; }

        public DateTime SelectedDate
        {
            get { return _selectedDate; }
            set
            {
                var day = value.Date;
                if (!SetProperty(ref _selectedDate, day)) return;
                if (!string.IsNullOrWhiteSpace(_searchText))
                {
                    _searchText = "";
                    RaisePropertyChanged("SearchText");
                }
                Refresh();
            }
        }

        public string SelectedDateLabel
        {
            get
            {
                return _selectedDate.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture)
                    + " "
                    + Weekdays[(int)_selectedDate.DayOfWeek];
            }
        }

        public string SearchText
        {
            get { return _searchText; }
            set
            {
                if (SetProperty(ref _searchText, value ?? "")) Refresh();
            }
        }

        public string EditorTitle
        {
            get { return _editorTitle; }
            set { SetProperty(ref _editorTitle, value ?? ""); }
        }

        public string EditorContent
        {
            get { return _editorContent; }
            set { SetProperty(ref _editorContent, value ?? ""); }
        }

        public string StatusText
        {
            get { return _statusText; }
            private set { SetProperty(ref _statusText, value ?? ""); }
        }

        public int MarkedDateCount
        {
            get { return MarkedDates.Count; }
        }

        public Note SelectedNote
        {
            get { return _selectedNote; }
            set
            {
                if (!SetProperty(ref _selectedNote, value)) return;
                EditorTitle = value == null ? "" : (value.Title ?? "");
                EditorContent = value == null ? "" : (value.Content ?? "");
            }
        }

        public DateNoteSummary SelectedMark
        {
            get { return _selectedMark; }
            set
            {
                if (!SetProperty(ref _selectedMark, value) || value == null) return;
                DateTime parsed;
                if (DateTime.TryParseExact(value.Date, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out parsed))
                {
                    SelectedDate = parsed.Date;
                }
            }
        }

        private void Reload()
        {
            var loaded = _repository.LoadAll() ?? new List<Note>();
            _all = loaded.Where(note => note != null && !string.IsNullOrWhiteSpace(note.Id)).ToList();
            Refresh();
        }

        private void Refresh()
        {
            var day = _selectedDate.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
            var query = (_searchText ?? "").Trim();
            List<Note> shown;
            if (query.Length == 0)
            {
                shown = _all.Where(note => string.Equals(note.Date, day, StringComparison.Ordinal))
                    .OrderByDescending(note => note.UpdatedAt ?? "")
                    .ToList();
                StatusText = shown.Count == 0 ? day + " 还没有记事" : day + " · " + shown.Count.ToString(CultureInfo.InvariantCulture) + " 条记事";
            }
            else
            {
                shown = _all.Where(note => Contains(note.Title, query) || Contains(note.Content, query))
                    .OrderByDescending(note => note.Date ?? "")
                    .ThenByDescending(note => note.UpdatedAt ?? "")
                    .ToList();
                StatusText = shown.Count == 0
                    ? "没有匹配「" + query + "」的记事"
                    : "跨日期找到 " + shown.Count.ToString(CultureInfo.InvariantCulture) + " 条记事";
            }

            var selectedId = _selectedNote == null ? null : _selectedNote.Id;
            Notes.Clear();
            foreach (var note in shown) Notes.Add(note);
            SelectedNote = shown.FirstOrDefault(note => note.Id == selectedId);
            RebuildMarks();
            RaisePropertyChanged("SelectedDateLabel");
            RaisePropertyChanged("MarkedDateCount");
        }

        private void RebuildMarks()
        {
            var groups = _all
                .Where(note => !string.IsNullOrWhiteSpace(note.Date))
                .GroupBy(note => note.Date)
                .OrderByDescending(group => group.Key)
                .Select(group => new DateNoteSummary
                {
                    Date = group.Key,
                    Count = group.Count(),
                    Label = group.Key + " · " + group.Count().ToString(CultureInfo.InvariantCulture) + " 条"
                })
                .ToList();
            MarkedDates.Clear();
            foreach (var item in groups) MarkedDates.Add(item);
        }

        private void CreateNote()
        {
            var note = new Note
            {
                Id = Guid.NewGuid().ToString("N"),
                Date = _selectedDate.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture),
                Title = "新建记事",
                Content = "",
                UpdatedAt = Timestamp()
            };
            _all.Add(note);
            _searchText = "";
            RaisePropertyChanged("SearchText");
            Persist();
            Refresh();
            SelectedNote = Notes.FirstOrDefault(item => item.Id == note.Id);
        }

        private void SaveNote()
        {
            if (_selectedNote == null) return;
            var note = _all.FirstOrDefault(item => item.Id == _selectedNote.Id);
            if (note == null) return;
            note.Title = _editorTitle ?? "";
            note.Content = _editorContent ?? "";
            note.UpdatedAt = Timestamp();
            Persist();
            Refresh();
        }

        private void DeleteNote()
        {
            if (_selectedNote == null) return;
            var id = _selectedNote.Id;
            _all.RemoveAll(item => item.Id == id);
            SelectedNote = null;
            Persist();
            Refresh();
        }

        private void GoToToday()
        {
            var today = DateTime.Today;
            if (_selectedDate.Date == today)
            {
                if (!string.IsNullOrWhiteSpace(_searchText))
                {
                    _searchText = "";
                    RaisePropertyChanged("SearchText");
                }
                Refresh();
                return;
            }
            SelectedDate = today;
        }

        private void Persist()
        {
            _repository.SaveAll(_all.ToList());
        }

        private static string Timestamp()
        {
            return DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss", CultureInfo.InvariantCulture);
        }

        private static bool Contains(string source, string query)
        {
            if (string.IsNullOrEmpty(source) || string.IsNullOrEmpty(query)) return false;
            return source.IndexOf(query, StringComparison.OrdinalIgnoreCase) >= 0;
        }
    }
}
