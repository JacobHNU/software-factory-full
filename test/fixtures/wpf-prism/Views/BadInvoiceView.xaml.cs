using System.Windows;
using System.Windows.Controls;

namespace Demo.Views
{
    public partial class BadInvoiceView : UserControl
    {
        public BadInvoiceView()
        {
            InitializeComponent();
            Total = Price * Qty;
        }

        private void OnSaveClick(object sender, RoutedEventArgs e)
        {
            if (Price < 0) return;
            Total = Price * Qty;
        }
    }
}
